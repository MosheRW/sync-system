import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEV_TOKEN_SECRET } from '../src/config/token-secret.js';

/**
 * Static checks of the production compose (#174, ADR 0033): the compose
 * file, the nginx config and templates, the shell scripts and the example
 * env file, plus the scripts' validation run with `sh` (skipped where `sh`
 * is missing; the ubuntu CI always has it). The live behaviour is covered
 * by deploy/production/smoke-check.sh.
 */

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function read(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8');
}

interface Service {
  image?: string;
  build?: unknown;
  profiles?: string[];
  command?: string[];
  entrypoint?: string[];
  user?: string;
  ports?: string[];
  expose?: string[];
  environment?: Record<string, string>;
  env_file?: unknown;
  volumes?: (string | { type: string; source: string; target: string; read_only?: boolean })[];
  secrets?: string[];
  read_only?: boolean;
  tmpfs?: string[];
  cap_drop?: string[];
  cap_add?: string[];
  privileged?: boolean;
  network_mode?: string;
  security_opt?: string[];
  healthcheck?: { test?: string[]; disable?: boolean };
  depends_on?: Record<string, { condition: string }>;
  restart?: string;
  mem_limit?: string;
  pids_limit?: number;
  logging?: { driver: string; options: Record<string, string> };
}

interface ComposeFile {
  name: string;
  services: Record<string, Service>;
  secrets: Record<string, { file: string }>;
  volumes: Record<string, unknown>;
}

const composeText = read('compose.production.yaml');
const compose = parse(composeText, { merge: true }) as ComposeFile;
const services = compose.services;
const ALWAYS_ON = ['nginx', 'certbot', 'sync-server', 'reader'];
const ALL_SERVICES = [...ALWAYS_ON, 'certbot-bootstrap'];

const nginxConf = read('deploy/production/nginx/nginx.conf');
const baseTemplate = read('deploy/production/nginx/templates/base.conf.template');
const httpsTemplate = read('deploy/production/nginx/templates/https.conf.template');
const startSh = read('deploy/production/nginx/start.sh');
const tlsWatchSh = read('deploy/production/nginx/tls-watch.sh');
const certbotSh = read('deploy/production/certbot/certbot.sh');
const deployHookSh = read('deploy/production/certbot/deploy-hook.sh');
const smokeSh = read('deploy/production/smoke-check.sh');
const envExample = read('deploy/production/production.env.example');

/** Every file under deploy/production, with its text. */
function deployFiles(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else out.push([path, read(path)]);
    }
  };
  walk('deploy/production');
  return out;
}

/** Lines of a config or script without comments (`#` to the end of the line). */
function code(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/(^|\s)#.*$/, ''))
    .join('\n');
}

/** The body of the first `<head> {` block after `from`, braces balanced. */
function block(text: string, head: string, from = 0): string {
  const start = text.indexOf(head, from);
  expect(start, head).toBeGreaterThanOrEqual(0);
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
    if (depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`unbalanced block ${head}`);
}

/** The body of a shell function `name() {` (up to the first line that is `}`). */
function shellFunction(text: string, name: string): string {
  const start = text.indexOf(`\n${name}() {\n`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return text.slice(start, text.indexOf('\n}\n', start));
}

const IMAGE_PIN = /:v?\d+\.\d+\.\d+(-[a-z0-9.]+)?@sha256:[0-9a-f]{64}$/;

describe('production compose services (#174 AC1, AC2, AC3)', () => {
  it('has the project name, four always-on services and the profile-gated bootstrap', () => {
    expect(compose.name).toBe('sync-system-production');
    expect(Object.keys(services).sort()).toEqual([...ALL_SERVICES].sort());
    for (const name of ALWAYS_ON) {
      expect(services[name]!.profiles, name).toBeUndefined();
    }
    const bootstrap = services['certbot-bootstrap']!;
    expect(bootstrap.profiles).toEqual(['bootstrap']);
    expect(bootstrap.image).toBe(services['certbot']!.image);
    expect(bootstrap.restart).toBe('no');
    expect(bootstrap.command).toEqual(['bootstrap']);
    expect(services['certbot']!.command).toEqual(['loop']);
    expect(bootstrap.depends_on).toBeUndefined();
    expect(bootstrap.healthcheck).toEqual({ disable: true });
    for (const name of ALWAYS_ON) {
      expect(Object.keys(services[name]!.depends_on ?? {}), name).not.toContain(
        'certbot-bootstrap',
      );
    }
  });

  it('builds nothing and pins every image, and every default image, by digest', () => {
    expect(composeText).not.toMatch(/^\s+build:/m);
    for (const name of ALL_SERVICES) {
      const image = services[name]!.image!;
      const fallback = /^\$\{[A-Z_]+:-(.+)\}$/.exec(image);
      expect(fallback?.[1] ?? image, name).toMatch(IMAGE_PIN);
    }
    expect(services['nginx']!.image).toBe(
      'nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03',
    );
    expect(services['sync-server']!.image).toMatch(
      /^\$\{SYNC_SERVER_IMAGE:-ghcr\.io\/mosherw\/sync-system-server:/,
    );
    expect(services['reader']!.image).toMatch(
      /^\$\{READER_IMAGE:-ghcr\.io\/mosherw\/sync-system-reader:/,
    );
  });

  it('publishes ports on nginx and the bootstrap only, IPv4 only (RC5 amended)', () => {
    expect(services['nginx']!.ports).toEqual(['0.0.0.0:80:8080', '0.0.0.0:443:8443']);
    expect(services['certbot-bootstrap']!.ports).toEqual(['0.0.0.0:80:8080']);
    for (const name of ['certbot', 'sync-server', 'reader']) {
      expect(services[name]!.ports, name).toBeUndefined();
    }
  });

  it.each(ALL_SERVICES)('hardens %s (RC5, AC13)', (name) => {
    const service = services[name]!;
    expect(service.read_only).toBe(true);
    expect(service.cap_drop).toEqual(['ALL']);
    expect(service.security_opt).toContain('no-new-privileges:true');
    expect(service.cap_add).toBeUndefined();
    expect(service.privileged).toBeUndefined();
    expect(service.network_mode).toBeUndefined();
    expect(service.env_file).toBeUndefined();
    expect(service.mem_limit).toMatch(/^\d+m$/);
    expect(service.pids_limit).toBeGreaterThan(0);
    expect(service.logging).toEqual({
      driver: 'json-file',
      options: { 'max-size': '10m', 'max-file': '3' },
    });
    expect(JSON.stringify(service.volumes ?? [])).not.toContain('docker.sock');
  });

  it.each(ALWAYS_ON)('gives %s a healthcheck and restart: unless-stopped', (name) => {
    expect(services[name]!.healthcheck?.test?.length).toBeGreaterThan(0);
    expect(services[name]!.restart).toBe('unless-stopped');
  });

  it('starts nginx after the apps and certbot after nginx, all healthy', () => {
    expect(services['nginx']!.depends_on).toEqual({
      'sync-server': { condition: 'service_healthy' },
      reader: { condition: 'service_healthy' },
    });
    expect(services['certbot']!.depends_on).toEqual({ nginx: { condition: 'service_healthy' } });
  });

  it('checks the health port and the watcher in nginx without matching its own shell', () => {
    const test = services['nginx']!.healthcheck!.test!;
    expect(test[0]).toBe('CMD-SHELL');
    expect(test[1]).toContain('http://127.0.0.1:8081/');
    expect(test[1]).toContain("pgrep -f 'tls-watc[h].sh'");
    expect(services['certbot']!.healthcheck!.test).toEqual([
      'CMD',
      'pgrep',
      '-f',
      'certbot.sh loop',
    ]);
  });
});

describe('production compose mounts and volumes (#174 AC11, RC5, RC6)', () => {
  it('declares the three named volumes', () => {
    expect(Object.keys(compose.volumes).sort()).toEqual([
      'acme-webroot',
      'letsencrypt',
      'nginx-certs',
    ]);
  });

  it('mounts only our config into nginx, and the certificate volumes read-only', () => {
    expect(services['nginx']!.volumes).toEqual([
      './deploy/production/nginx/nginx.conf:/etc/nginx/nginx.conf:ro',
      './deploy/production/nginx/templates:/etc/nginx/templates:ro',
      './deploy/production/nginx/start.sh:/opt/sync-system/start.sh:ro',
      './deploy/production/nginx/tls-watch.sh:/opt/sync-system/tls-watch.sh:ro',
      'nginx-certs:/etc/nginx/certs:ro',
      'acme-webroot:/var/www/certbot:ro',
    ]);
    expect(services['nginx']!.tmpfs).toEqual([
      '/tmp',
      '/etc/nginx/rendered:uid=101,gid=101,mode=0700',
    ]);
    expect(services['nginx']!.entrypoint).toEqual(['/bin/sh', '/opt/sync-system/start.sh']);
  });

  it('keeps the ACME account volume in the certbot services only', () => {
    expect(services['certbot']!.volumes).toEqual([
      './deploy/production/certbot:/opt/sync-system:ro',
      'letsencrypt:/etc/letsencrypt',
      'acme-webroot:/var/www/certbot',
      'nginx-certs:/nginx-certs',
    ]);
    // No acme-webroot, apps file or secret in the bootstrap (RC5 amended).
    expect(services['certbot-bootstrap']!.volumes).toEqual([
      './deploy/production/certbot:/opt/sync-system:ro',
      'letsencrypt:/etc/letsencrypt',
      'nginx-certs:/nginx-certs',
    ]);
    expect(services['certbot-bootstrap']!.secrets).toBeUndefined();
    for (const name of ['nginx', 'sync-server', 'reader']) {
      expect(JSON.stringify(services[name]!.volumes ?? []), name).not.toContain('letsencrypt');
    }
  });

  it('runs both certbot services as 0:101 with the four certbot variables only', () => {
    for (const name of ['certbot', 'certbot-bootstrap']) {
      const service = services[name]!;
      expect(service.user, name).toBe('0:101');
      expect(service.entrypoint, name).toEqual(['/bin/sh', '/opt/sync-system/certbot.sh']);
      expect(Object.keys(service.environment!).sort(), name).toEqual([
        'ACME_AGREE_TOS',
        'ACME_EMAIL',
        'ACME_STAGING',
        'SYNC_DOMAIN',
      ]);
      expect(service.environment!['ACME_STAGING']).toBe('${ACME_STAGING:-0}');
    }
  });

  it('mounts the apps registry read-only and the token secret as a compose secret', () => {
    const volumes = services['sync-server']!.volumes!;
    expect(volumes).toHaveLength(1);
    const registry = volumes[0] as { type: string; source: string; target: string };
    expect(registry).toMatchObject({
      type: 'bind',
      target: '/config/apps.json',
      read_only: true,
    });
    expect(registry.source).toMatch(/^\$\{SYNC_APPS_FILE:\?/);
    expect(services['sync-server']!.secrets).toEqual(['sync_token_secret']);
    expect(compose.secrets['sync_token_secret']!.file).toMatch(/^\$\{SYNC_TOKEN_SECRET_FILE:\?/);
    expect(services['reader']!.volumes).toBeUndefined();
  });
});

describe('production compose secrets and env (#174 AC9, AC10, RC7)', () => {
  it('fails on every missing required variable with a message', () => {
    for (const name of [
      'SYNC_DOMAIN',
      'ACME_EMAIL',
      'ACME_AGREE_TOS',
      'SYNC_APPS_FILE',
      'SYNC_TOKEN_SECRET_FILE',
      'READER_SYNC_API_KEY',
    ]) {
      expect(composeText, name).toMatch(
        new RegExp(`\\$\\{${name}:\\?[^}]*docs/production\\.md\\}`),
      );
    }
  });

  it('gives the sync server the token secret by file, in production mode, and nothing else', () => {
    expect(services['sync-server']!.environment).toEqual({
      NODE_ENV: 'production',
      SYNC_CONFIG_PATH: '/config/apps.json',
      TOKEN_SECRET_FILE: '/run/secrets/sync_token_secret',
      HOST: '0.0.0.0',
      PORT: '8080',
      LOG_LEVEL: 'info',
    });
  });

  it('gives the reader only reader variables and the same-origin sync URL', () => {
    const env = services['reader']!.environment!;
    for (const name of Object.keys(env)) {
      expect(name, name).toMatch(/^(READER_[A-Z_]+|PORT|HOST)$/);
    }
    expect(env['READER_SYNC_URL']).toMatch(/^wss:\/\/\$\{SYNC_DOMAIN:\?[^}]*\}\/ws$/);
  });

  it('passes the resource settings through and leaves the folder to the image (#177)', () => {
    const env = services['reader']!.environment!;
    for (const name of ['READER_RESOURCES_MODE', 'READER_FONT_UI', 'READER_FONT_READING']) {
      expect(env[name], name).toBe(`\${${name}:-}`);
    }
    // The image sets READER_RESOURCES_DIR=/resources; no mount is on by default.
    expect(env['READER_RESOURCES_DIR']).toBeUndefined();
    expect(services['reader']!.volumes).toBeUndefined();
    expect(services['reader']!.read_only).toBe(true);
    expect(composeText).toContain('#   - /srv/reader-resources:/resources:ro');
  });

  it('holds no token secret, Redis URL or development value anywhere', () => {
    const files: [string, string][] = [['compose.production.yaml', composeText], ...deployFiles()];
    for (const [path, text] of files) {
      expect(text, path).not.toMatch(/^\s*TOKEN_SECRET\s*[:=]/m);
      expect(text, path).not.toContain('REDIS_URL');
      expect(text, path).not.toContain('dev-only');
      expect(text, path).not.toContain('apps.dev.json');
      expect(text, path).not.toContain(DEV_TOKEN_SECRET);
      expect(text, path).not.toMatch(/NODE_ENV:\s*development/);
    }
  });

  it('never traces or dumps the environment in the scripts (RC7)', () => {
    for (const [path, text] of deployFiles().filter(([p]) => p.endsWith('.sh'))) {
      expect(code(text), path).not.toMatch(/set -[a-z]*x|\benv\b\s*$|\bprintenv\b/m);
    }
    // ACME_EMAIL (operator PII) reaches only its validation and certbot.
    const uses = code(certbotSh)
      .split('\n')
      .filter((line) => /\$\{?ACME_EMAIL/.test(line))
      .map((line) => line.trim());
    expect(uses).toEqual([
      'valid_email "${ACME_EMAIL:-}" ||',
      '--email "$ACME_EMAIL" --agree-tos --no-eff-email --non-interactive \\',
    ]);
  });
});

describe('production env example (#174 AC11, security N1)', () => {
  const values = new Map<string, string>();
  for (const line of envExample.split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    if (match) values.set(match[1]!, match[2]!);
  }

  it('lists every variable of the contract and nothing else', () => {
    expect([...values.keys()].sort()).toEqual(
      [
        'SYNC_DOMAIN',
        'ACME_EMAIL',
        'ACME_AGREE_TOS',
        'ACME_STAGING',
        'SYNC_APPS_FILE',
        'SYNC_TOKEN_SECRET_FILE',
        'READER_SYNC_API_KEY',
        'SYNC_SERVER_IMAGE',
        'READER_IMAGE',
        'READER_ENTRY',
        'READER_BOOK',
        'READER_LIBRARY',
        'READER_UI_LANG',
        'READER_FONTS',
        'READER_RESOURCES_MODE',
        'READER_FONT_UI',
        'READER_FONT_READING',
        'NGINX_WS_CONN_PER_IP',
        'NGINX_WS_RATE',
        'NGINX_WS_BURST',
        'NGINX_HTTP_CONN_PER_IP',
        'NGINX_HTTP_RATE',
        'NGINX_HTTP_BURST',
      ].sort(),
    );
  });

  it('holds placeholders, example domains and example paths only', () => {
    expect(values.get('SYNC_DOMAIN')).toBe('sync.example.org');
    for (const name of ['ACME_EMAIL', 'ACME_AGREE_TOS', 'READER_SYNC_API_KEY']) {
      expect(values.get(name), name).toMatch(/^REPLACE-/);
    }
    for (const name of ['SYNC_APPS_FILE', 'SYNC_TOKEN_SECRET_FILE']) {
      expect(values.get(name), name).toMatch(/^\/etc\/sync-system\//);
    }
    expect(values.get('ACME_STAGING')).toBe('0');
    for (const [name, value] of values) {
      if (
        !/^(SYNC_DOMAIN|ACME_|SYNC_APPS_FILE|SYNC_TOKEN_SECRET_FILE|READER_SYNC_API_KEY)/.test(name)
      ) {
        expect(value, name).toBe('');
      }
    }
  });

  it('never turns on a compose profile (N1)', () => {
    expect(envExample).not.toMatch(/^\s*COMPOSE_PROFILES\s*=/m);
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
      .split('\0')
      .filter((path) => /(^|\/)\.env[^/]*$|\.env$/.test(path));
    for (const path of tracked) {
      expect(read(path), path).not.toMatch(/^\s*COMPOSE_PROFILES\s*=/m);
    }
    expect(code(composeText)).not.toContain('COMPOSE_PROFILES');
  });

  it('is ignored by git when a real env file is copied next to it', () => {
    const ignored = (path: string): boolean => {
      try {
        execFileSync('git', ['check-ignore', '-q', path], { cwd: repoRoot, stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    };
    expect(ignored('deploy/production/production.env')).toBe(true);
    expect(ignored('deploy/production/production.env.example')).toBe(false);
  });
});

describe('production nginx config (#174 AC4-AC6, AC13, AC14, RC3, RC4, RC6, RC8, RC9)', () => {
  const https = code(httpsTemplate);
  const base = code(baseTemplate);
  /** The named 8443 server: the server block that holds `listen 8443 ssl;`. */
  const named = block(
    https,
    'server {',
    https.lastIndexOf('server {', https.indexOf('listen 8443 ssl;')),
  );

  it('includes exactly mime.types and the two rendered files (RC6)', () => {
    const includes = [...code(nginxConf).matchAll(/^\s*include\s+([^;]+);/gm)].map((m) => m[1]);
    expect(includes).toEqual([
      '/etc/nginx/mime.types',
      '/etc/nginx/rendered/base.conf',
      '/etc/nginx/rendered/https.conf',
    ]);
    for (const text of [base, https]) {
      expect(text).not.toMatch(/^\s*include\s/m);
    }
    expect(code(nginxConf)).toMatch(/^\s*server_tokens off;/m);
    expect(code(nginxConf)).toMatch(/^\s*access_log off;/m);
    expect(code(nginxConf)).toMatch(/^\s*pid \/tmp\/nginx\.pid;/m);
  });

  it('serves the ACME challenge with root, not alias, and redirects the rest to the domain', () => {
    expect(base).toContain(
      'location ^~ /.well-known/acme-challenge/ {\n    root /var/www/certbot;\n    default_type text/plain;\n  }',
    );
    for (const text of [base, https]) {
      expect(text).not.toMatch(/\balias\b|\bautoindex\b/);
      expect(text).not.toContain('$host');
    }
    expect(base).toContain('return 301 https://${SYNC_DOMAIN}$request_uri;');
  });

  it('listens on IPv4 only and adds no forwarding header or CSP', () => {
    for (const text of [base, https]) {
      expect(text).not.toMatch(/listen\s+\[::/);
      expect(text).not.toMatch(/X-Forwarded-For/i);
      expect(text).not.toMatch(/add_header\s+Content-Security-Policy/i);
    }
    expect(base).toMatch(/resolver 127\.0\.0\.11 valid=10s ipv6=off;/);
  });

  it('rejects other names and sets TLS from the domain directory', () => {
    const fallback = block(https, 'server {');
    expect(fallback).toMatch(/listen 8443 ssl default_server;/);
    expect(fallback).toMatch(/ssl_reject_handshake on;/);
    expect(fallback).toMatch(/return 421;/);
    expect(named).toContain('server_name ${SYNC_DOMAIN};');
    expect(named).toContain('ssl_certificate /etc/nginx/certs/${SYNC_DOMAIN}/fullchain.pem;');
    expect(named).toContain('ssl_certificate_key /etc/nginx/certs/${SYNC_DOMAIN}/privkey.pem;');
    expect(https).toMatch(/^ssl_protocols TLSv1\.2 TLSv1\.3;$/m);
    expect(https).toMatch(/^ssl_session_tickets off;$/m);
  });

  it('sends the four security headers at server level only, with always (RC3)', () => {
    for (const header of [
      'Strict-Transport-Security "max-age=31536000"',
      'X-Content-Type-Options "nosniff"',
      'Referrer-Policy "no-referrer"',
      'X-Frame-Options "DENY"',
    ]) {
      expect(named).toContain(`add_header ${header} always;`);
    }
    const locations = [...named.matchAll(/location [^{]+\{/g)].map((m) =>
      block(named, m[0], m.index),
    );
    expect(locations.length).toBe(4);
    for (const body of locations) {
      expect(body).not.toContain('add_header');
    }
    expect(base).not.toContain('add_header');
  });

  it('sets the client timeouts on the 80 and 443 servers (RC4)', () => {
    const port80 = block(
      base,
      'server {',
      base.lastIndexOf('server {', base.indexOf('listen 8080 default_server;')),
    );
    for (const server of [port80, named]) {
      expect(server).toContain('client_header_timeout 10s;');
      expect(server).toContain('client_body_timeout 10s;');
      expect(server).toContain('keepalive_timeout 15s;');
    }
  });

  it('proxies only = /ws to the sync server, always as /ws (RC9, AC4, AC5)', () => {
    expect([...https.matchAll(/proxy_pass http:\/\/sync_server/g)]).toHaveLength(1);
    const ws = block(named, 'location = /ws');
    expect(ws).toContain('proxy_pass http://sync_server/ws;');
    expect(ws).toContain('proxy_read_timeout 120s;');
    expect(ws).toContain('proxy_set_header Upgrade $http_upgrade;');
    expect(block(named, 'location = /health')).toContain('return 404;');
    expect(block(named, 'location = /ready')).toContain('return 404;');
    const reader = block(named, 'location / {');
    expect(reader).toContain('proxy_pass http://reader;');
    expect(reader).toMatch(/limit_except GET HEAD \{\s*deny all;\s*\}/);
  });

  it('limits both locations per IP with the env values (RC8, AC14)', () => {
    const ws = block(named, 'location = /ws');
    expect(ws).toContain('limit_conn ws_conn ${NGINX_WS_CONN_PER_IP};');
    expect(ws).toContain('limit_req zone=ws_req burst=${NGINX_WS_BURST} nodelay;');
    const reader = block(named, 'location / {');
    expect(reader).toContain('limit_conn http_conn ${NGINX_HTTP_CONN_PER_IP};');
    expect(reader).toContain('limit_req zone=http_req burst=${NGINX_HTTP_BURST} nodelay;');
    expect(base).toContain('rate=${NGINX_WS_RATE};');
    expect(base).toContain('rate=${NGINX_HTTP_RATE};');
    for (const line of [
      'limit_conn_status 429;',
      'limit_req_status 429;',
      'limit_conn_log_level info;',
      'limit_req_log_level info;',
    ]) {
      expect(base).toContain(line);
    }
  });

  it('renders only validated names (RC1, security L4)', () => {
    const filter = /NGINX_ENVSUBST_FILTER='([^']+)'/.exec(startSh)?.[1];
    expect(filter).toBe('^(SYNC_DOMAIN|NGINX_(WS|HTTP)_(CONN_PER_IP|RATE|BURST))$');
    const names = new Set(
      [...(baseTemplate + httpsTemplate).matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]!),
    );
    expect([...names].sort()).toEqual(
      [
        'SYNC_DOMAIN',
        'NGINX_WS_CONN_PER_IP',
        'NGINX_WS_RATE',
        'NGINX_WS_BURST',
        'NGINX_HTTP_CONN_PER_IP',
        'NGINX_HTTP_RATE',
        'NGINX_HTTP_BURST',
      ].sort(),
    );
    for (const name of names) {
      expect(name).toMatch(new RegExp(filter!));
      expect(startSh, name).toContain(name);
    }
  });
});

describe('production scripts, static (#174 AC7, AC8, ADR 0033, RC1, RC2, L8)', () => {
  it('validates and checks the certificate before the image entrypoint renders anything', () => {
    const run = startSh.slice(startSh.indexOf('if [ "${1:-}" = \'--check\' ]'));
    expect(run.indexOf('if ! preflight; then')).toBeGreaterThan(-1);
    expect(run.indexOf('if ! preflight; then')).toBeLessThan(
      run.indexOf('exec /docker-entrypoint.sh'),
    );
    expect(startSh).toContain('/bin/sh /opt/sync-system/tls-watch.sh');
  });

  it('runs certbot standalone only in bootstrap, and renews through the webroot', () => {
    const bootstrap = shellFunction(certbotSh, 'do_bootstrap');
    expect(bootstrap).toContain('--standalone');
    expect(bootstrap).toContain('--http-01-port 8080');
    expect(bootstrap).toContain('--deploy-hook "$HOOK"');
    expect(bootstrap).toContain('--key-type ecdsa');
    expect(bootstrap).not.toMatch(/while|until/);
    for (const name of ['do_loop', 'do_dry_run']) {
      const body = shellFunction(certbotSh, name);
      expect(body, name).toContain('--webroot -w /var/www/certbot');
      expect(body, name).not.toContain('--standalone');
      expect(body, name).not.toContain('certonly');
    }
    expect(shellFunction(certbotSh, 'do_dry_run')).toContain('--dry-run');
    expect(shellFunction(certbotSh, 'do_dry_run')).not.toContain('--deploy-hook');
    expect(certbotSh).toContain("HOOK='/bin/sh /opt/sync-system/deploy-hook.sh'");
  });

  it('validates the domain first in every certbot mode', () => {
    for (const name of ['do_bootstrap', 'do_loop', 'do_dry_run']) {
      const body = shellFunction(certbotSh, name);
      expect(body.trim().split('\n')[1]!.trim(), name).toBe('check_domain');
    }
  });

  it('copies with a unique temp file, 0440, and an exact lineage match (RC2, N2, L8)', () => {
    const hook = code(deployHookSh);
    expect(hook).toContain('[ "${RENEWED_LINEAGE:-}" = "$lineage" ]');
    expect(hook).toContain('umask 0077');
    expect(hook).toContain('mkdir -m 0750 "$dest"');
    expect(hook).toContain('chmod 0750 "$dest"');
    expect(hook).toContain('mktemp "$dest/');
    expect(hook).toContain('chmod 0440 "$tmp"');
    expect(hook).toContain('trap cleanup EXIT');
    expect(hook).toMatch(/for file in privkey\.pem fullchain\.pem; do/);
    expect(hook).not.toMatch(/\bcp\s/);
    // The only modes ever set; never anything wider (RC2).
    const chmods = [...hook.matchAll(/chmod (\S+)/g)].map((m) => m[1]);
    expect(chmods.sort()).toEqual(['0440', '0750']);
  });

  it('never logs a hash or key material from the watcher (L8)', () => {
    const logs = [...code(tlsWatchSh).matchAll(/log '([^']*)'/g)].map((m) => m[1]);
    expect(logs).toEqual([
      'certificate changed, reloaded',
      'certificate changed, reload failed, retrying in 30 s',
    ]);
    expect(code(tlsWatchSh)).toContain('nginx -t -q');
    expect(code(tlsWatchSh)).not.toMatch(/(echo|printf)[^\n]*\$(current|next)/);
  });

  it('checks the copied certificate modes in the smoke check (RC2)', () => {
    expect(smokeSh).toContain("stat -c '%a %u %g'");
    expect(smokeSh).toContain("'750 0 101'");
    expect(smokeSh).toContain("'440 0 101'");
  });

  it('keeps the shared domain validation identical in the three scripts', () => {
    const fn = (text: string): string => shellFunction(text, 'valid_domain');
    expect(fn(certbotSh)).toBe(fn(startSh));
    expect(fn(deployHookSh)).toBe(fn(startSh));
  });
});

/** `sh` on this machine, or undefined (the ubuntu CI always has one). */
function findSh(): string | undefined {
  const probe = spawnSync('sh', ['-c', 'exit 0'], { encoding: 'utf8' });
  return probe.status === 0 ? 'sh' : undefined;
}

const sh = findSh();

describe.skipIf(sh === undefined)(
  'production scripts, run with sh (#174 AC7, AC14, RC1, N3)',
  () => {
    const work = mkdtempSync(join(tmpdir(), 'prod-compose-'));
    const marker = join(work, 'certbot-called');
    // A fake certbot on PATH that leaves a marker: validation must stop the
    // script before any certbot call.
    writeFileSync(
      join(work, 'certbot'),
      `#!/bin/sh\necho called > '${marker.replace(/\\/g, '/')}'\n`,
    );
    chmodSync(join(work, 'certbot'), 0o755);
    afterAll(() => rmSync(work, { recursive: true, force: true }));

    function runScript(
      path: string,
      args: string[],
      env: Record<string, string>,
    ): { status: number | null; output: string } {
      rmSync(marker, { force: true });
      const result = spawnSync(sh!, [join(repoRoot, path), ...args], {
        encoding: 'utf8',
        timeout: 10_000,
        env: { PATH: `${work}${delimiter}${process.env['PATH'] ?? ''}`, ...env },
      });
      return { status: result.status, output: `${result.stdout}${result.stderr}` };
    }

    const nginxEnv = { SYNC_DOMAIN: 'sync.example.org' };

    it('holds nginx back without a certificate: --check exits 1 with the bootstrap command', () => {
      const { status, output } = runScript(
        'deploy/production/nginx/start.sh',
        ['--check'],
        nginxEnv,
      );
      expect(status).toBe(1);
      expect(output).toContain(
        'sync-system nginx NOT STARTED: no TLS certificate for sync.example.org',
      );
      expect(output).toContain('run --rm --service-ports certbot-bootstrap');
      expect(output).toContain('docs/production.md');
    });

    it('rejects a rate with an injected directive and never prints the value (N3)', () => {
      const { status, output } = runScript('deploy/production/nginx/start.sh', ['--check'], {
        ...nginxEnv,
        NGINX_WS_RATE: '1;evil',
      });
      expect(status).toBe(1);
      expect(output).toContain('config error: NGINX_WS_RATE must look like 60r/m');
      expect(output).not.toContain('evil');
      expect(output).not.toContain('no TLS certificate');
    });

    it.each([
      ['a newline and ;', 'sync.example.org\n;}server{listen 1;'],
      ['an upper-case letter', 'Sync.example.org'],
      ['an IP address', '192.0.2.1'],
      ['no dot', 'localhost'],
      ['a path', 'a/../b.example.org'],
      ['an empty label', 'a..example.org'],
      ['a leading hyphen in a label', 'a.-b.example.org'],
      ['a 64-character label', `${'a'.repeat(64)}.example.org`],
    ])('rejects SYNC_DOMAIN with %s in start.sh (RC1)', (_what, domain) => {
      const { status, output } = runScript('deploy/production/nginx/start.sh', ['--check'], {
        SYNC_DOMAIN: domain,
      });
      expect(status).toBe(1);
      expect(output).toContain('config error: SYNC_DOMAIN must be a lowercase DNS name');
      expect(output).not.toContain('server{');
      expect(output).not.toContain('listen 1;');
    });

    it.each([
      ['NGINX_WS_CONN_PER_IP', '0'],
      ['NGINX_WS_CONN_PER_IP', '100001'],
      ['NGINX_WS_BURST', '-1'],
      ['NGINX_WS_BURST', '050'],
      ['NGINX_HTTP_CONN_PER_IP', '5 6'],
      ['NGINX_HTTP_RATE', '20r/h'],
      ['NGINX_HTTP_RATE', '0r/s'],
      ['NGINX_HTTP_RATE', '1234567r/s'],
      ['NGINX_HTTP_BURST', '1\n2'],
    ])('rejects %s=%j (RC1)', (name, value) => {
      const { status, output } = runScript('deploy/production/nginx/start.sh', ['--check'], {
        ...nginxEnv,
        [name]: value,
      });
      expect(status).toBe(1);
      expect(output).toContain(`config error: ${name} must`);
    });

    it('accepts the documented limits and falls back to the defaults when empty', () => {
      for (const env of [
        {
          NGINX_WS_CONN_PER_IP: '100000',
          NGINX_WS_RATE: '999999r/m',
          NGINX_WS_BURST: '0',
          NGINX_HTTP_CONN_PER_IP: '1',
          NGINX_HTTP_RATE: '1r/s',
          NGINX_HTTP_BURST: '100000',
        },
        {
          NGINX_WS_CONN_PER_IP: '',
          NGINX_WS_RATE: '',
          NGINX_WS_BURST: '',
          NGINX_HTTP_CONN_PER_IP: '',
          NGINX_HTTP_RATE: '',
          NGINX_HTTP_BURST: '',
        },
      ]) {
        const { status, output } = runScript('deploy/production/nginx/start.sh', ['--check'], {
          ...nginxEnv,
          ...env,
        });
        expect(status).toBe(1);
        expect(output).not.toContain('config error');
        expect(output).toContain('no TLS certificate');
      }
    });

    const bootstrapEnv = {
      SYNC_DOMAIN: 'sync.example.org',
      ACME_EMAIL: 'admin@example.org',
      ACME_AGREE_TOS: 'yes',
      ACME_STAGING: '0',
    };

    it.each([
      ['ACME_AGREE_TOS=no', { ACME_AGREE_TOS: 'no' }, 'ACME_AGREE_TOS must be exactly yes'],
      ['a bad domain', { SYNC_DOMAIN: 'sync.example.org;x' }, 'SYNC_DOMAIN must be'],
      ['an email with a space', { ACME_EMAIL: 'admin @example.org' }, 'ACME_EMAIL must be'],
      ['an email with two @', { ACME_EMAIL: 'a@b@example.org' }, 'ACME_EMAIL must be'],
      ['ACME_STAGING=2', { ACME_STAGING: '2' }, 'ACME_STAGING must be 0'],
      ['an empty ACME_STAGING', { ACME_STAGING: '' }, 'ACME_STAGING must be 0'],
    ])('stops the bootstrap with %s before calling certbot (RC1, N3)', (_what, change, message) => {
      const { status, output } = runScript('deploy/production/certbot/certbot.sh', ['bootstrap'], {
        ...bootstrapEnv,
        ...change,
      });
      expect(status).toBe(1);
      expect(output).toContain(`config error: ${message}`);
      expect(output).not.toContain('example.org;x');
      expect(output).not.toContain('admin @example.org');
      expect(output).not.toContain('a@b@example.org');
      expect(() => readFileSync(marker)).toThrow();
    });

    it.each(['loop', 'dry-run'])('stops %s on a bad domain before calling certbot', (mode) => {
      const { status, output } = runScript('deploy/production/certbot/certbot.sh', [mode], {
        SYNC_DOMAIN: '../etc',
      });
      expect(status).toBe(1);
      expect(output).toContain('config error: SYNC_DOMAIN must be');
      expect(() => readFileSync(marker)).toThrow();
    });

    it('exits 2 with a usage line on an unknown mode', () => {
      for (const args of [['renew'], []]) {
        const { status, output } = runScript(
          'deploy/production/certbot/certbot.sh',
          args,
          bootstrapEnv,
        );
        expect(status).toBe(2);
        expect(output).toContain('usage: certbot.sh bootstrap | loop | dry-run');
      }
    });

    it.each([
      ['a parent path', '/etc/letsencrypt/live/../x'],
      ['another domain', '/etc/letsencrypt/live/other.example.org'],
      ['a prefix', '/etc/letsencrypt/live/sync.example.org/../sync.example.org'],
      ['nothing', ''],
    ])('refuses a RENEWED_LINEAGE with %s in the deploy hook (L8)', (_what, lineage) => {
      const { status, output } = runScript('deploy/production/certbot/deploy-hook.sh', [], {
        SYNC_DOMAIN: 'sync.example.org',
        RENEWED_LINEAGE: lineage,
      });
      expect(status).toBe(1);
      expect(output).toContain(
        'RENEWED_LINEAGE is not the lineage of sync.example.org; nothing copied',
      );
    });

    it('refuses a bad domain in the deploy hook before building a path', () => {
      const { status, output } = runScript('deploy/production/certbot/deploy-hook.sh', [], {
        SYNC_DOMAIN: '..',
        RENEWED_LINEAGE: '/etc/letsencrypt/live/..',
      });
      expect(status).toBe(1);
      expect(output).toContain('SYNC_DOMAIN must be a lowercase DNS name');
    });
  },
);

describe('production docs (#174 AC15, AC17, security M3, L7, L9, N1, N4)', () => {
  const guide = read('docs/production.md');

  it('is linked from the README and the operator guide, with the dev-compose warning', () => {
    for (const [path, link] of [
      ['README.md', '](docs/production.md)'],
      ['docs/operator-guide.md', '](production.md)'],
    ] as const) {
      const text = read(path).replace(/\s+/g, ' ');
      expect(text, path).toContain(link);
      expect(text, path).toContain('must not be exposed to the internet');
    }
    expect(read('apps/reader/README.md')).toContain('](../../docs/production.md)');
  });

  it('covers the first run, the certificate tasks and the security notes', () => {
    const text = guide.replace(/\s+/g, ' ');
    for (const needle of [
      'Single instance, not highly available',
      'must not be exposed to the internet',
      '$dc run --rm --service-ports certbot-bootstrap',
      'NOT STARTED: no TLS certificate for',
      'port is already allocated',
      'ACME_STAGING=1',
      'certbot.sh dry-run',
      "Don't run a bare `certbot renew`",
      'certbot delete --non-interactive --cert-name',
      '$dc down -v',
      'never set `COMPOSE_PROFILES=bootstrap`',
      'maxConnections',
      'docker buildx imagetools inspect',
      'Protect both like the token secret',
      'writable only by root',
      "The reader's API key is public",
      'smoke-check.sh',
    ]) {
      expect(text, needle).toContain(needle);
    }
  });
});

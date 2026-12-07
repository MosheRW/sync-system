import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KNOWN_SERVER_VARIABLES } from '../src/config/known-vars.js';
import { DEV_REDIS_PASSWORD } from '../src/config/redis.js';
import { DEV_TOKEN_SECRET } from '../src/config/token-secret.js';
import {
  actionPinDirectoryViolations,
  workflowDirectoryViolations,
  workflowFiles,
  workflowPolicyViolations,
} from './helpers/workflow-policy.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** The two published images (ADR 0017 server, ADR 0023 reader). */
const DOCKERFILES = ['apps/sync-server/Dockerfile', 'apps/reader/Dockerfile'];

function read(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8');
}

/** True if git ignores `path` (exit 0 from git check-ignore). */
function isIgnored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: repoRoot, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('secrets stay out of git and the image (M1)', () => {
  it('ignores real registries and env files but not the committed examples', () => {
    for (const path of ['config/apps.json', 'config/prod.json', '.env', '.env.local']) {
      expect(isIgnored(path), path).toBe(true);
    }
    for (const path of ['config/apps.dev.json', 'config/apps.example.json']) {
      expect(isIgnored(path), path).toBe(false);
    }
  });

  it('keeps config, env files, logs and VCS data out of the Docker build context', () => {
    const lines = read('.dockerignore').split(/\r?\n/);
    for (const entry of ['config/', '.env*', '**/*.log', '.git', 'docs', 'coverage']) {
      expect(lines, entry).toContain(entry);
    }
  });

  it('also keeps nested env files and app registries out of the build context (S3)', () => {
    const lines = read('.dockerignore').split(/\r?\n/);
    // A bare pattern matches only at the context root; these match at any depth.
    expect(lines).toContain('**/.env*');
    expect(lines).toContain('**/config/apps*.json');
    // The server source has a src/config directory, so no pattern may drop
    // every directory named config.
    for (const entry of ['**/config', '**/config/', '**/config/**']) {
      expect(lines, entry).not.toContain(entry);
    }
  });

  it.each(DOCKERFILES)('never copies the repo root into the image (%s)', (path) => {
    const dockerfile = read(path);
    const copies = dockerfile.split(/\r?\n/).filter((line) => /^COPY\s/.test(line));
    expect(copies.length).toBeGreaterThan(0);
    for (const line of copies) {
      expect(line, line).not.toMatch(/^COPY\s+(--\S+\s+)*\.\s/);
      expect(line, line).not.toMatch(/(^|\s)config\//);
      expect(line, line).not.toContain('.env');
    }
  });
});

describe.each(DOCKERFILES)('image license and labels (#37 C8, ADR 0017, ADR 0023): %s', (path) => {
  const dockerfile = read(path);
  const runtime = dockerfile.slice(dockerfile.search(/^FROM\s.*\sAS runtime$/m));

  it('copies the single LICENSE file into the runtime stage only', () => {
    const licenseCopies = dockerfile
      .split(/\r?\n/)
      .filter((line) => /^COPY\s/.test(line) && /LICENSE/.test(line));
    expect(licenseCopies).toEqual(['COPY LICENSE ./LICENSE']);
    expect(runtime).toMatch(/^COPY LICENSE \.\/LICENSE$/m);
  });

  it('has the static OCI labels and no version or revision label', () => {
    expect(runtime).toContain(
      'org.opencontainers.image.source="https://github.com/MosheRW/sync-system"',
    );
    // The reader also ships the SIL OFL 1.1 web fonts (#176, ADR 0034).
    const licenses = path.startsWith('apps/reader/') ? 'GPL-3.0-only AND OFL-1.1' : 'GPL-3.0-only';
    expect(runtime).toContain(`org.opencontainers.image.licenses="${licenses}"`);
    expect(runtime).toContain('org.opencontainers.image.title=');
    expect(runtime).toContain('org.opencontainers.image.description=');
    expect(dockerfile).not.toMatch(/org\.opencontainers\.image\.(version|revision)/);
  });

  it('has no ARG or ENV that carries a credential', () => {
    const names = dockerfile
      .split(/\r?\n/)
      .filter((line) => /^(ARG|ENV)\s/.test(line))
      .map((line) => line.replace(/^(ARG|ENV)\s+/, '').split(/[=\s]/)[0] ?? '');
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name, name).not.toMatch(/TOKEN|SECRET|PASSWORD|KEY/i);
    }
  });
});

describe('reader image contents (#77 security control 2)', () => {
  const dockerfile = read('apps/reader/Dockerfile');
  const runtime = dockerfile.slice(dockerfile.search(/^FROM\s.*\sAS runtime$/m));

  it('copies exactly the allow-listed build output and LICENSE into the runtime stage', () => {
    const copies = runtime.split(/\r?\n/).filter((line) => /^COPY\s/.test(line));
    expect(copies).toEqual([
      'COPY --from=build /out/package.json ./',
      'COPY --from=build /out/node_modules ./node_modules',
      'COPY --from=build /out/dist ./dist',
      'COPY --from=build /out/dist-server ./dist-server',
      'COPY LICENSE ./LICENSE',
    ]);
  });

  it('builds without source maps (Vite and the server tsc)', () => {
    expect(read('apps/reader/vite.config.ts')).toMatch(/^\s+sourcemap: false,$/m);
    expect(read('apps/reader/tsconfig.server.json')).toMatch(/^\s+"sourceMap": false$/m);
  });

  it('runs the server as the unprivileged node user, with /health as the HEALTHCHECK', () => {
    const userAt = runtime.search(/^USER node$/m);
    expect(userAt).toBeGreaterThan(-1);
    expect(userAt).toBeLessThan(runtime.search(/^CMD /m));
    expect(runtime).toMatch(/^HEALTHCHECK .*\n.*\/health'/m);
    expect(runtime).toMatch(/^CMD \["node", "dist-server\/server\/main\.js"\]$/m);
  });
});

describe('pinned supply chain (L8)', () => {
  it.each(DOCKERFILES)('pins every Dockerfile base image by digest (%s)', (path) => {
    const froms = read(path)
      .split(/\r?\n/)
      .filter((line) => /^FROM\s/.test(line));
    const external = froms.filter((line) => !/^FROM\s+(base|build)\b/.test(line));
    expect(external.length).toBeGreaterThan(0);
    for (const line of external) {
      expect(line, line).toMatch(/@sha256:[0-9a-f]{64}\b/);
    }
  });

  it('keeps package.json in the runtime image, next to dist/ (#36 AC33)', () => {
    const dockerfile = read('apps/sync-server/Dockerfile');
    const runtime = dockerfile.slice(dockerfile.search(/^FROM\s.*\sAS runtime$/m));
    const copies = runtime.split(/\r?\n/).filter((line) => /^COPY\s/.test(line));
    // Either the whole `pnpm deploy` output (which always holds package.json)
    // or package.json by name.
    const whole = copies.some((line) => /^COPY\s+--from=build\s+\/out\/?\s+\.\/?$/.test(line));
    const explicit = copies.some((line) => /package\.json/.test(line));
    expect(whole || explicit, copies.join('\n')).toBe(true);
    expect(dockerfile).toMatch(
      /pnpm --filter @mosherw\/sync-system-server deploy --prod --legacy \/out/,
    );
    expect(runtime).toMatch(/^CMD \["node", "dist\/index\.js"\]$/m);
  });

  it.each(DOCKERFILES)('runs as the unprivileged node user (%s)', (path) => {
    expect(read(path)).toMatch(/^USER node$/m);
  });

  it('binds compose to loopback and sets NODE_ENV=development for the dev key (M3, M6)', () => {
    const compose = read('compose.yaml');
    expect(compose).toContain("'127.0.0.1:8080:8080'");
    expect(compose).toMatch(/NODE_ENV: development/);
    expect(compose).toContain('/health');
  });

  it('sets the documented dev token secret in compose (#5 AC3)', () => {
    const compose = read('compose.yaml');
    const match = /^\s*TOKEN_SECRET:\s*(\S+)\s*$/m.exec(compose);
    expect(match?.[1]).toBe(DEV_TOKEN_SECRET);
    expect(compose).not.toMatch(/TOKEN_SECRET_PREVIOUS/);
  });
});

describe('optional Redis compose override (#35 AC30, security C2, C3, C5)', () => {
  const override = read('compose.redis.yaml');
  const redis = override.slice(override.indexOf('  redis:'), override.indexOf('  sync-server:'));

  it('leaves the default compose file on the memory store', () => {
    const compose = read('compose.yaml');
    expect(compose).not.toMatch(/^\s+redis:/m);
    expect(compose).not.toContain('REDIS_URL');
  });

  it('pins the Redis image by digest and publishes no host port', () => {
    expect(redis).toMatch(/image: redis:7\.2\.\d+-alpine@sha256:[0-9a-f]{64}$/m);
    expect(redis).not.toMatch(/^\s+ports:/m);
  });

  it('requires a password, keeps nothing on disk and never evicts', () => {
    const lines = redis.split(/\r?\n/).map((line) => line.trim());
    const flag = (name: string) => lines[lines.indexOf(`- ${name}`) + 1];
    expect(flag('--requirepass')).toBe(`- ${DEV_REDIS_PASSWORD}`);
    expect(flag('--save')).toBe("- ''");
    expect(flag('--appendonly')).toBe("- 'no'");
    expect(flag('--maxmemory-policy')).toBe('- noeviction');
    expect(redis).not.toMatch(/^\s+volumes:/m);
    expect(redis).toMatch(/tmpfs:\s*\n\s+- \/data/);
  });

  it('gives the sync server the dev password, which only development accepts (C5)', () => {
    const url = /REDIS_URL:\s*(\S+)/.exec(override)?.[1];
    expect(url).toBe(`redis://:${DEV_REDIS_PASSWORD}@redis:6379`);
    expect(read('compose.yaml')).toMatch(/NODE_ENV: development/);
  });

  it('pins @redis/client exactly (#35 AC28, ADR 0010)', () => {
    const pkg = JSON.parse(read('apps/sync-server/package.json')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['@redis/client']).toBe('6.3.1');
  });
});

describe('two-instance compose example (#35 AC23, security P2-8)', () => {
  const multi = read('compose.multi.yaml');
  const nginx = read('config/nginx-multi.conf');
  /** One service block of compose.multi.yaml. */
  const service = (name: string): string => {
    const start = multi.indexOf(`\n  ${name}:`);
    const rest = multi.slice(start + 1);
    const next = rest.search(/\n {2}[a-z][a-z0-9-]*:/);
    return next === -1 ? rest : rest.slice(0, next);
  };

  it('pins the unprivileged nginx image by digest', () => {
    expect(service('lb')).toMatch(
      /image: nginxinc\/nginx-unprivileged:[0-9.]+-alpine@sha256:[0-9a-f]{64}$/m,
    );
  });

  it('publishes only the load balancer, on loopback; both servers have no host port', () => {
    expect(service('lb')).toContain("- '127.0.0.1:8080:8080'");
    expect(service('sync-server')).toMatch(/ports: !reset \[\]/);
    expect(service('sync-server-2')).toMatch(/ports: !reset \[\]/);
    expect(multi.match(/^\s+ports:/gm)).toHaveLength(3);
    expect(multi).not.toContain('0.0.0.0:');
  });

  it('locks the load balancer down and keeps the Redis rules of compose.redis.yaml', () => {
    const lb = service('lb');
    expect(lb).toMatch(/read_only: true/);
    expect(lb).toMatch(/cap_drop:\s*\n\s+- ALL/);
    expect(lb).toContain('no-new-privileges:true');
    expect(lb).toContain('./config/nginx-multi.conf:/etc/nginx/conf.d/default.conf:ro');
    // Redis is not redefined here: the C3 and C5 rules above still hold.
    expect(multi).not.toMatch(/^ {2}redis:/m);
    const url = /REDIS_URL:\s*(\S+)/.exec(service('sync-server-2'))?.[1];
    expect(url).toBe(`redis://:${DEV_REDIS_PASSWORD}@redis:6379`);
    // The second instance reuses the first one's image (no second build).
    expect(service('sync-server-2')).toMatch(/build: !reset null/);
    expect(service('sync-server-2')).toContain('image: sync-system/sync-server:dev');
  });

  it('balances round robin with the WebSocket upgrade, no stickiness and no access log', () => {
    expect(nginx).toMatch(/proxy_http_version 1\.1;/);
    expect(nginx).toMatch(/proxy_set_header Upgrade \$http_upgrade;/);
    expect(nginx).toMatch(/proxy_set_header Connection \$connection_upgrade;/);
    expect(nginx).toMatch(/proxy_read_timeout 120s;/);
    // One rotation for all worker processes, and a stopped instance skipped fast.
    expect(nginx).toMatch(/^\s*zone sync_servers \d+k;/m);
    expect(nginx).toMatch(/proxy_connect_timeout 2s;/);
    expect(nginx).toMatch(/access_log off;/);
    expect(nginx).toContain('server sync-server:8080;');
    expect(nginx).toContain('server sync-server-2:8080;');
    const directives = nginx
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    for (const sticky of [/\bip_hash\b/, /\bhash\b/, /\bsticky\b/]) {
      expect(directives).not.toMatch(sticky);
    }
  });
});

describe('CI workflow (AC28, L1, L8)', () => {
  const workflow = read('.github/workflows/ci.yml');
  const workflowsDir = join(repoRoot, '.github/workflows');

  /**
   * Every workflow file with its text, from the directory listing (#141).
   * Asserts the list holds ci.yml, inside the calling it, so no per-file
   * loop can run over nothing (security R4).
   */
  function everyWorkflow(): [string, string][] {
    const files = workflowFiles(workflowsDir);
    expect(files).toContain('ci.yml');
    return files.map((name) => [name, read(`.github/workflows/${name}`)]);
  }

  it('runs the workflow policy on every .github/workflows file (#141)', () => {
    expect(workflowFiles(workflowsDir)).toContain('ci.yml');
    expect(workflowDirectoryViolations(workflowsDir)).toEqual([]);
  });

  it('pins every action to a 40-char commit SHA, in every workflow file', () => {
    const usesLines = (text: string): string[] =>
      text.split(/\r?\n/).filter((line) => /^\s*-?\s*uses:/.test(line));
    expect(usesLines(workflow).length).toBeGreaterThan(0);
    // Parsed check (security M-1): also flow style and quoted keys.
    expect(actionPinDirectoryViolations(workflowsDir)).toEqual([]);
    for (const [name, text] of everyWorkflow()) {
      for (const line of usesLines(text)) {
        expect(line, `${name}: ${line}`).toMatch(/@[0-9a-f]{40}\s+#\s*v\d/);
      }
    }
  });

  it('runs on push and pull_request, or is explicitly paused (#54), with a read-only token and no secrets', () => {
    // ADR 0026: triggers (ADR 0018 states) and token, on the parsed YAML.
    expect(workflowPolicyViolations(workflow)).toEqual([]);
    for (const [name, text] of everyWorkflow()) {
      expect(text, name).not.toContain('pull_request_target');
      expect(text, name).not.toContain('secrets.');
    }
  });

  it('runs the Redis suites against a pinned, loopback, password-only Redis (#35 AC31, F15)', () => {
    const start = workflow.slice(
      workflow.indexOf('name: Start Redis'),
      workflow.indexOf('name: Audit'),
    );
    expect(start).toMatch(/redis:7\.2\.\d+-alpine@sha256:[0-9a-f]{64}/);
    expect(start).toContain('-p 127.0.0.1:6379:6379');
    expect(start).toContain('--requirepass ci-only-redis-password');
    expect(start).toContain('--save "" --appendonly no');
    const test = workflow.slice(
      workflow.indexOf('run: pnpm test'),
      workflow.indexOf('name: Build'),
    );
    expect(test).toContain('SYNC_TEST_REDIS_URL: redis://:ci-only-redis-password@127.0.0.1:6379');
    expect(test).toMatch(/CI: 'true'/);
    expect(workflow.indexOf('name: Start Redis')).toBeLessThan(workflow.indexOf('run: pnpm test'));
  });

  it('checks the four compose files and gives the check job 25 minutes (#35 AC23, AC31, #174)', () => {
    const check = workflow.slice(workflow.indexOf('  check:'), workflow.indexOf('  e2e:'));
    expect(check).toMatch(/timeout-minutes: 25/);
    const compose = check.slice(check.indexOf('name: Compose files'), check.indexOf('name: Build'));
    for (const files of [
      '-f compose.yaml config -q',
      '-f compose.yaml -f compose.redis.yaml config -q',
      '-f compose.yaml -f compose.redis.yaml -f compose.multi.yaml config -q',
      '--env-file deploy/production/production.env.example -f compose.production.yaml config -q',
    ]) {
      expect(compose).toContain(`docker compose ${files}`);
    }
  });

  it('installs from the lockfile, audits, then runs every check', () => {
    const steps = [
      'pnpm install --frozen-lockfile',
      'pnpm audit --audit-level=high',
      'pnpm lint',
      'pnpm typecheck',
      'pnpm test',
      'pnpm build',
      'pnpm pack:check',
      'pnpm smoke',
    ];
    let last = -1;
    for (const step of steps) {
      const index = workflow.indexOf(`run: ${step}`);
      expect(index, step).toBeGreaterThan(last);
      last = index;
    }
    // Pack and smoke run in the check job, after its Build (#37 AC56).
    expect(last).toBeLessThan(workflow.indexOf('  e2e:'));
  });
});

describe('operator guide documents the lifecycle (#13 AC4, AC38, RC14)', () => {
  it('has one timers table with every timer, default and env ceiling', () => {
    const readme = read('docs/operator-guide.md');
    const table = readme.slice(readme.indexOf('## Timers'), readme.indexOf('## Roles and'));
    for (const text of [
      'disconnectGraceSeconds',
      'inactivityLimitMinutes',
      'keepAliveCountdownSeconds',
      'maxSessionMinutes',
      'defaultHandoff',
      'DISCONNECT_GRACE_SECONDS_CEILING',
      'KEEP_ALIVE_COUNTDOWN_SECONDS_CEILING',
    ]) {
      expect(table, text).toContain(text);
    }
  });

  it('states the name rule, the restart residuals and the operating assumptions', () => {
    const readme = read('docs/operator-guide.md');
    for (const text of [
      'Render them as text, never as HTML',
      'One instance per token secret',
      'NTP',
      'Two restarts in a row',
      'Restart residual',
      'Recovery closure',
      'Automatic handoff gives full control',
    ]) {
      expect(readme.toLowerCase(), text).toContain(text.toLowerCase());
    }
  });

  it('documents every REDIS_* variable and the Redis operating rules (#35 AC32)', () => {
    const readme = read('docs/operator-guide.md');
    const table = readme.slice(
      readme.indexOf('## Environment variables'),
      readme.indexOf('## Storage (Redis)'),
    );
    for (const name of [
      'REDIS_URL',
      'REDIS_KEY_PREFIX',
      'REDIS_CONNECT_TIMEOUT_SECONDS',
      'REDIS_COMMAND_TIMEOUT_MS',
    ]) {
      expect(table, name).toContain(`| \`${name}\``);
    }
    const storage = readme
      .slice(readme.indexOf('## Storage (Redis)'), readme.indexOf('## Joining'))
      .replace(/\s+/g, ' ');
    for (const text of [
      'Any number of sync server instances can share one Redis and key prefix',
      'noeviction',
      'No persistence',
      'ACL SETUSER',
      'Startup error: Redis is unreachable (REDIS_URL)',
      '`1001`',
      'HTTP 503',
      'Limits stay per instance',
    ]) {
      expect(storage, text).toContain(text);
    }
  });

  it('documents several instances, the compose example and the join budget (#35 AC6, AC22, AC23, AC32)', () => {
    const readme = read('docs/operator-guide.md');
    expect(readme).not.toContain('One instance only');
    expect(readme).toMatch(/^## Several instances$/m);
    const flat = readme.replace(/\s+/g, ' ');
    for (const text of [
      'compose.multi.yaml',
      // #41: the per-app join budget is global, with ADR 0025 and the clock note.
      'The per-app join budget is shared by every instance.',
      'closes its connection with `1001` like any other request that needs storage',
      'keep instance clocks within well under a second of each other (NTP)',
      // #99: the wrong-door budget is global too; tokens.check stays per instance.
      'The per-app wrong-door budget is shared by every instance too.',
      '**`tokens.check` stays per instance.**',
      'stop every instance before starting the new ones',
      'An outage longer than 10 seconds closes every group session of the instance with `1001`',
      'including leader-only frames with display names',
      '+publish +subscribe +unsubscribe +ping',
      'No sticky sessions are needed',
    ]) {
      expect(flat, text).toContain(text);
    }
    expect(flat).not.toContain('+@pubsub`');
    expect(flat).not.toContain('The join-attempt budget multiplies by the number of instances.');
    expect(flat).not.toContain('Join attempts are limited per instance');
  });

  it('states the token rules after #13: no lifelong take-back, supersede kills stale codes', () => {
    const readme = read('docs/operator-guide.md').replace(/\s+/g, ' ');
    // Before #13 any leader token could take the lead back until the end.
    expect(readme).not.toContain('can take the lead back until the group ends');
    for (const text of [
      "A displaced leader's token only rejoins as a member",
      'the leader displaced by the last handoff',
      'A take-back cannot be taken back',
      'no code or QR ticket of the stale leader survives',
    ]) {
      expect(readme, text).toContain(text);
    }
  });
});

describe('operator guide documents health, readiness and config errors (#36 AC36, AC40, AC41)', () => {
  const readme = read('docs/operator-guide.md');

  it('lists exactly the known server variables in the env table', () => {
    const table = readme.slice(
      readme.indexOf('## Environment variables'),
      readme.indexOf('## Storage (Redis)'),
    );
    const names = [...table.matchAll(/^\| `([A-Z][A-Z0-9_]*)` +\|/gm)].map((m) => m[1]);
    expect([...names].sort()).toEqual([...KNOWN_SERVER_VARIABLES].sort());
  });

  it('documents /ready for load balancers and why /health must not route', () => {
    const section = readme.slice(
      readme.indexOf('## Health and readiness'),
      readme.indexOf('## Config file'),
    );
    expect(section).toContain('GET /ready');
    expect(section).toContain('{"status":"not_ready","storage":"<kind>"}');
    expect(section).toContain('Do not route on `/health`');
    expect(section).toContain('only from the load balancer');
  });

  it('keeps /health as the compose healthcheck', () => {
    for (const file of ['compose.yaml']) {
      const compose = read(file);
      expect(compose).toContain("fetch('http://127.0.0.1:8080/health')");
      expect(compose).not.toContain('/ready');
    }
  });

  it('states the unknown-variable rule in the upgrade notes and links the startup-error list', () => {
    const upgrading = readme.slice(
      readme.indexOf('## Upgrading'),
      readme.indexOf('## Token secret'),
    );
    expect(upgrading).toContain('Unknown look-alike variables now stop startup');
    expect(upgrading).toContain('REDIS_PASSWORD');
    expect(upgrading).toContain('REDIS_HOST');
    expect(upgrading).toContain('rename them outside');
    expect(readme).toContain('[`docs/startup-errors.md`](startup-errors.md)');
    expect(readme).toContain('](decisions/0015-unknown-environment-variables.md)');
  });
});

/** The bodies of every fenced code block in a Markdown file (#51). */
function codeBlocks(markdown: string): string[] {
  const text = markdown.replace(/\r\n/g, '\n');
  return [...text.matchAll(/^ *```[^\n]*\n([\s\S]*?)^ *```/gm)].map((m) => m[1] ?? '');
}

/**
 * A secret on the docker command line: `-e`, `--env`, `--env=`, `--build-arg`, quoted or
 * glued (#51 M4, #59). A build arg stays in the image history, so it is flagged whatever
 * its value.
 */
const SECRET_ON_COMMAND_LINE =
  /(?:^|\s)(?:-e|--env|--build-arg)(?:\s+|=)?["']?(TOKEN_SECRET(_PREVIOUS)?|REDIS_URL)\b/m;

/** The `-e`/`--env`/`--build-arg` secret in `text`, if any, also across `\` line continuations. */
function secretOnCommandLine(text: string): string | null {
  const joined = text.replace(/\r\n/g, '\n').replace(/\\\n[ \t]*/g, ' ');
  return SECRET_ON_COMMAND_LINE.exec(joined)?.[0] ?? null;
}

/**
 * A Dockerfile `ENV`/`ARG` naming a secret, anywhere in the instruction: it stays in the
 * image (#59). Also behind `ONBUILD`, and lowercase `arg` or `onbuild env` (a bare lowercase
 * `env` is the shell command, which {@link literalSecrets} checks).
 */
const SECRET_IN_IMAGE =
  /^[ \t]*(?:(?:ONBUILD|onbuild)[ \t]+(?:ENV|env|ARG|arg)|ENV|ARG|arg)[ \t][^\n]*?\b(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)\b/m;

/**
 * The Dockerfile `ENV`/`ARG` instruction naming a secret in `text`, also across `\` lines.
 * Before joining, lines are dropped the way Docker drops them (#126 N3): a comment line
 * (first non-blank character `#`) anywhere, and a blank line inside a continued instruction.
 * A dropped line never sets or clears the continued state, so `ENV A=1 \` + `# note` +
 * `TOKEN_SECRET=x` is one instruction, and a standalone `# note \` does not swallow the next
 * line. Accepted gap: the `# escape=` parser directive (a backtick as the continuation
 * character) is not modelled.
 */
function secretInImage(text: string): string | null {
  const kept: string[] = [];
  let continued = false;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^[ \t]*#/.test(line) || (continued && /^[ \t]*$/.test(line))) continue;
    kept.push(line);
    continued = /\\[ \t]*$/.test(line);
  }
  const joined = kept.join('\n').replace(/\\[ \t]*\n/g, ' ');
  return SECRET_IN_IMAGE.exec(joined)?.[0] ?? null;
}

/**
 * A secret assignment: `NAME: value`, `NAME=value`, `NAME+=value`, `- NAME=value`, at line
 * start, after `{`, `[` or `,` in a flow map/sequence, after a shell `&&`, `&`, `||`, `|`, `;`,
 * `(` or `` ` `` (#126 N2), or a `case` arm's `)` (#126 security S3), or after a systemd
 * `Environment=`; optionally behind `export`, `readonly`, `local`,
 * `env`, `sudo`, `time`, `declare` or `typeset`, each with at most one `-<flags>` (#51, #59).
 * A bare `NAME=` after a blank is matched too (group `word`), which covers every prefix
 * (`env -i`, `sudo env`, `export A=1 NAME=x`, Dockerfile `ENV A=1 NAME=x`) without a list;
 * it takes no quote or `-` before the name, so `printf 'NAME=%s'` stays out.
 * The match ends where the value starts and {@link literalSecrets} checks the value in place,
 * so no match re-reads the rest of the line: many keys on one line stay linear (#59).
 * The named groups give the value's context: see {@link valueContext}.
 */
const SECRET_ASSIGNMENT =
  /(?:(?:^|(?<lead>(?<!\$)\{|\[|,|&&?|\|\|?|;|\(|\)|`|Environment=))[ \t]*(?<keyword>(?:export|readonly|local|env|sudo|time|declare|typeset)(?:[ \t]+-[A-Za-z]+)?[ \t]+)?(?<dash>-[ \t]*)?["']?|(?<=[ \t])(?<word>))(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)["']?[ \t]*(?<sep>:|\+?=)[ \t]*/gm;

/**
 * A Kubernetes `- name: NAME` line followed by a `value:` line (#59). Kubernetes does not
 * expand `${...}`, so every such value is a literal; `valueFrom:` is the safe form.
 */
const SECRET_IN_KUBERNETES_ENV =
  /^[ \t]*(?:-[ \t]+)?name:[ \t]*["']?(TOKEN_SECRET(?:_PREVIOUS)?|REDIS_URL)["']?[ \t]*\n[ \t]*value:[^\n]*/gm;

/**
 * A whole value with no literal part: `${NAME}`, `${NAME:?msg}`, `${NAME?msg}` (bare or
 * double-quoted), a generated `"$(openssl rand ...)"` or a compose `"$$(cat /run/secrets/x)"`
 * (#59). Free text inside a value is capped at 200 characters, so each of many unterminated
 * values on one line costs at most that much (a longer message counts as a literal).
 * The `openssl rand` arguments are an allow list of letters, digits, `_`, blanks and `-`
 * (#126 N3): `-base64 32` passes, while `;`, `&`, `|`, `$`, backticks, quotes and
 * parentheses, which could append a literal, do not.
 */
const SAFE_VALUE_TOKEN = String.raw`(?:\$\{\w+(?::?\?[^}\n]{0,200})?\}|"\$\{\w+(?::?\?[^}"\n]{0,200})?\}"|"\$\(openssl rand [\w -]{1,200}\)"|"\$\$\(cat /run/secrets/[\w.-]+\)")`;

/**
 * A safe token followed by what ends a value in its context, and nothing else (#59): in a
 * YAML block value only the end of the line or a ` #` comment, in a flow collection also
 * `,`, `}` or `]`, in a shell command also `&&`, `&`, `||`, `|`, `;`, `)` or a trailing `\`.
 * A backtick is never a terminator (#126 security S1): a glued `` ` `` opens a command
 * substitution whose output joins the value (`${X}`echo abc``), and an opening one can't be
 * told from a closing one without a parser. So `` `NAME=${NAME}` `` is flagged on purpose.
 * Anything else after the token (`${X}, abc` in a block value, `${X}; abc` in YAML) is part
 * of the value. Sticky: tried at the value's index only.
 * A trailing `\` ends a shell value only after a blank (#126 N1): the shell joins a glued
 * `${X}\` + newline + `abc` into `${X}abc`. This also flags a glued `${X}\` before an
 * indented line, which the shell splits into two words: a deliberate false positive (#126
 * security S4), not a gap to close by allowing a glued `\` again.
 */
const SAFE_SECRET_VALUE = {
  yaml: new RegExp(String.raw`${SAFE_VALUE_TOKEN}(?=[ \t]*$|[ \t]+#)`, 'my'),
  flow: new RegExp(String.raw`${SAFE_VALUE_TOKEN}(?=[ \t]*(?:$|[,}\]])|[ \t]+#)`, 'my'),
  shell: new RegExp(
    String.raw`${SAFE_VALUE_TOKEN}(?=[ \t]*(?:$|&&?|\|\|?|;|\))|[ \t]+\\$|[ \t]+#)`,
    'my',
  ),
};

type ValueContext = keyof typeof SAFE_SECRET_VALUE;

/**
 * Where a {@link SECRET_ASSIGNMENT} value sits: after `{`, `[` or `,` in a flow collection;
 * at line start as `NAME: value` or `- NAME=value` in a YAML block; else in a shell command.
 * `null`: no safe form, as systemd `Environment=` does not expand `${...}`.
 */
function valueContext(groups: Record<string, string | undefined>): ValueContext | null {
  const { lead, keyword, dash, sep, word } = groups;
  if (lead === 'Environment=') return null;
  if (lead === '{' || lead === '[' || lead === ',') return 'flow';
  const atLineStart = lead === undefined && word === undefined && keyword === undefined;
  if (atLineStart && (sep === ':' || dash !== undefined)) return 'yaml';
  return 'shell';
}

/** Whether the value at `index` in `text` never holds a secret: see {@link SAFE_SECRET_VALUE}. */
function isSafeSecretValue(text: string, index: number, context: ValueContext | null): boolean {
  if (context === null) return false;
  const safe = SAFE_SECRET_VALUE[context];
  safe.lastIndex = index;
  return safe.test(text);
}

/** The assignments in `block` that set a secret to a literal value (key and start of value). */
function literalSecrets(block: string): string[] {
  const text = block.replace(/\r\n/g, '\n');
  const assignments = [...text.matchAll(SECRET_ASSIGNMENT)]
    // `text NAME: more` after a blank is prose or a YAML value, not an assignment.
    .filter((m) => !(m.groups?.word !== undefined && m.groups.sep === ':'))
    .filter((m) => !isSafeSecretValue(text, m.index + m[0].length, valueContext(m.groups ?? {})))
    .map((m) => {
      const valueStart = m.index + m[0].length;
      const value = text.slice(valueStart, valueStart + 60).split('\n')[0] ?? '';
      return `${m[0]}${value}`.trim();
    });
  const kubernetes = [...text.matchAll(SECRET_IN_KUBERNETES_ENV)].map((m) => m[0].trim());
  return [...assignments, ...kubernetes];
}

describe('operator guide passes secrets safely (#51)', () => {
  const guide = read('docs/operator-guide.md');
  const blocks = codeBlocks(guide);

  it('has guards that catch what they are meant to catch (self-check)', () => {
    for (const bad of [
      'docker run -e TOKEN_SECRET=x img',
      'docker run -e "TOKEN_SECRET=x" img',
      "docker run -e'TOKEN_SECRET_PREVIOUS=x' img",
      'docker run -eREDIS_URL=x img',
      'docker run --env "REDIS_URL=x" img',
      'docker run --env=TOKEN_SECRET=x img',
      '  -e TOKEN_SECRET="$(cat /run/secrets/x)" img',
      'docker run -e \\\n  TOKEN_SECRET=x img',
      'docker run --env \\\r\n  "REDIS_URL=x" img',
      'docker build --build-arg TOKEN_SECRET=x .',
      'docker build --build-arg=REDIS_URL=x .',
      'docker build --build-arg "TOKEN_SECRET_PREVIOUS=x" .',
      'docker build --build-arg TOKEN_SECRET .',
      'docker build \\\n  --build-arg TOKEN_SECRET=x .',
    ]) {
      expect(secretOnCommandLine(bad), bad).not.toBeNull();
    }
    for (const ok of [
      'docker run --env-file "$HOME/sync-server.env" img',
      '-e SYNC_CONFIG_PATH=/x',
      'docker run -e SYNC_CONFIG_PATH=/x \\\n  --env-file "$HOME/sync-server.env" img',
      'docker build --build-arg NODE_VERSION=22 .',
      'docker build --build-arg TOKEN_SECRET_FILE=/run/secrets/x .',
      '-e TOKEN_SECRET_FILE=/run/secrets/sync_token_secret',
    ]) {
      expect(secretOnCommandLine(ok), ok).toBeNull();
    }
    for (const bad of [
      'ENV TOKEN_SECRET=abc',
      'ENV TOKEN_SECRET abc',
      'ARG REDIS_URL=redis://:pw@redis',
      'ARG TOKEN_SECRET_PREVIOUS',
      'ENV NODE_ENV=production TOKEN_SECRET=abc',
      'ENV TOKEN_SECRET=${TOKEN_SECRET}',
      '  ENV "REDIS_URL"="redis://:pw@redis"',
      // Continued instructions and ONBUILD (#59 security L3).
      'ARG A \\\n    TOKEN_SECRET',
      'ENV A=1 \\\n    TOKEN_SECRET=${TOKEN_SECRET}',
      'ENV A=1 \\  \r\n    B=2 \\\n    REDIS_URL',
      'ONBUILD ENV TOKEN_SECRET=x',
      'ONBUILD ARG REDIS_URL',
      'arg TOKEN_SECRET',
      'onbuild env TOKEN_SECRET=x',
      // Comment and blank lines inside a continued instruction (#126 N3).
      'ENV A=1 \\\n# note\n    TOKEN_SECRET=x',
      'ENV A=1 \\\n# note\n    TOKEN_SECRET_PREVIOUS=x',
      'ENV A=1 \\\n  # note\n    REDIS_URL=x',
      'ARG A \\\n\n    TOKEN_SECRET',
      'ARG A \\\n\n    TOKEN_SECRET_PREVIOUS',
      'ARG A \\\n  \t\n    REDIS_URL',
      'ENV A=1 \\\n  # c \\\n\n    REDIS_URL=x',
      'ENV A=1 \\\n  # c \\\n\n    TOKEN_SECRET=x',
      'ENV A=1 \\\n  # c \\\n\n    TOKEN_SECRET_PREVIOUS=x',
      'ENV A=1 \\\r\n  # c \\\r\n\r\n    TOKEN_SECRET=x',
      'ARG A \\\r\n\r\n    REDIS_URL',
      '# note \\\nENV TOKEN_SECRET=x',
    ]) {
      expect(secretInImage(bad), bad).not.toBeNull();
    }
    for (const ok of [
      'ENV TOKEN_SECRET_FILE=/run/secrets/sync_token_secret',
      'ENV REDIS_URL_FILE=/run/secrets/redis_url',
      'ARG NODE_VERSION',
      'ENV NODE_ENV=production',
      '# ENV TOKEN_SECRET=abc',
      'ARG A \\\n    TOKEN_SECRET_FILE',
      'ONBUILD ENV TOKEN_SECRET_FILE=/run/secrets/s',
      'RUN echo \\\n    TOKEN_SECRET',
      'env TOKEN_SECRET="$(openssl rand -base64 32)" node dist/index.js',
      'ENV A=1 \\\n# note\n    TOKEN_SECRET_FILE=/run/secrets/s',
      'ENV A=1\n\n# TOKEN_SECRET=x\nRUN echo TOKEN_SECRET',
    ]) {
      expect(secretInImage(ok), ok).toBeNull();
    }
    expect(literalSecrets('    TOKEN_SECRET: abc')).toHaveLength(1);
    expect(literalSecrets("      - 'REDIS_URL=redis://:pw@redis:6379'")).toHaveLength(1);
    expect(literalSecrets('      - TOKEN_SECRET_PREVIOUS=abc')).toHaveLength(1);
    expect(literalSecrets('    TOKEN_SECRET: ${TOKEN_SECRET:?set it}')).toHaveLength(0);
    expect(literalSecrets('        TOKEN_SECRET="$$(cat /run/secrets/s)" &&')).toHaveLength(0);
    for (const bad of [
      'export TOKEN_SECRET=abc',
      '  export REDIS_URL="redis://:pw@redis:6379"',
      '    TOKEN_SECRET: ${TOKEN_SECRET:-abc}',
      '    TOKEN_SECRET: ${TOKEN_SECRET-abc}',
      '    TOKEN_SECRET: ${TOKEN_SECRET:=abc}',
      '    TOKEN_SECRET: ${TOKEN_SECRET=abc}',
      '    TOKEN_SECRET: "${TOKEN_SECRET:-abc}"',
      '    environment: { TOKEN_SECRET: abc }',
      '    environment: { SYNC_CONFIG_PATH: /x, REDIS_URL: redis://:pw@redis }',
      '    environment: { TOKEN_SECRET: ${TOKEN_SECRET}, TOKEN_SECRET_PREVIOUS: abc }',
      '    TOKEN_SECRET: ${TOKEN_SECRET}abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET:?}abc',
      '    REDIS_URL: ${SCHEME}://:pw@redis',
      '    TOKEN_SECRET: "${TOKEN_SECRET}abc"',
      '    TOKEN_SECRET: "${TOKEN_SECRET}"abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET}"',
      'TOKEN_SECRET="$(openssl rand -base64 32)abc" \\',
      '        TOKEN_SECRET="$$(cat /run/secrets/s)abc" &&',
      '    TOKEN_SECRET: ${TOKEN_SECRET},abc',
      // Unterminated, so flagged; must also finish fast (no backtracking blow-up).
      'TOKEN_SECRET: ${' + 'x'.repeat(100_000),
      'env TOKEN_SECRET=abc node dist/index.js',
      'cd /srv && TOKEN_SECRET=abc node dist/index.js',
      'cd /srv && export REDIS_URL=redis://:pw@redis',
      'true || TOKEN_SECRET=abc',
      'cd /srv; TOKEN_SECRET_PREVIOUS=abc',
      '    environment: [TOKEN_SECRET=abc]',
      '    environment: [SYNC_CONFIG_PATH=/x, REDIS_URL=redis://:pw@redis]',
      'declare -x TOKEN_SECRET=abc',
      'declare -rx TOKEN_SECRET=abc',
      'readonly REDIS_URL=redis://:pw@redis',
      // A terminator only ends a value in its own context (#59 security L1).
      '    TOKEN_SECRET: ${TOKEN_SECRET}, abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET}; abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET} && abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET} || abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET}]abc',
      '    TOKEN_SECRET: ${TOKEN_SECRET} \\',
      '    TOKEN_SECRET: ${TOKEN_SECRET}#abc',
      '      - TOKEN_SECRET=${TOKEN_SECRET}; abc',
      '    environment: { TOKEN_SECRET: ${TOKEN_SECRET}; abc }',
      '    environment: [TOKEN_SECRET=${TOKEN_SECRET} && abc]',
      'TOKEN_SECRET=${TOKEN_SECRET}, abc',
      'TOKEN_SECRET=${TOKEN_SECRET}}abc',
      // More assignment forms (#59 security L2).
      'declare TOKEN_SECRET=abc',
      'typeset TOKEN_SECRET=abc',
      'local TOKEN_SECRET=abc',
      'declare -x -r TOKEN_SECRET=abc',
      'export "TOKEN_SECRET=abc"',
      'local -r "REDIS_URL=redis://:pw@redis"',
      'export A=1 TOKEN_SECRET=abc',
      'env A=1 TOKEN_SECRET=abc node dist/index.js',
      'sudo TOKEN_SECRET=abc node dist/index.js',
      'time TOKEN_SECRET=abc node dist/index.js',
      'env -i TOKEN_SECRET=abc node dist/index.js',
      'sudo env -i TOKEN_SECRET=abc node dist/index.js',
      '(TOKEN_SECRET=abc node dist/index.js)',
      'echo x |TOKEN_SECRET=abc node dist/index.js',
      'echo x | TOKEN_SECRET=abc node dist/index.js',
      'TOKEN_SECRET+=abc',
      'ENV NODE_ENV=production TOKEN_SECRET=abc',
      'Environment=TOKEN_SECRET=abc',
      'Environment="REDIS_URL=redis://:pw@redis"',
      'Environment=TOKEN_SECRET=${TOKEN_SECRET}',
      // A `\` glued to a safe value joins the next line into it (#126 N1).
      'TOKEN_SECRET=${TOKEN_SECRET}\\\nabc',
      'TOKEN_SECRET_PREVIOUS=${TOKEN_SECRET_PREVIOUS}\\\nabc',
      'REDIS_URL=${REDIS_URL}\\\nabc',
      'TOKEN_SECRET="$(openssl rand -base64 32)"\\\nabc',
      'TOKEN_SECRET="$$(cat /run/secrets/s)"\\\nabc',
      // A single `&` and a backtick also start an assignment (#126 N2).
      'x&TOKEN_SECRET=abc',
      'x&TOKEN_SECRET_PREVIOUS=abc',
      'x&REDIS_URL=redis://:pw@redis',
      '`TOKEN_SECRET=abc`',
      '`TOKEN_SECRET_PREVIOUS=abc`',
      '`REDIS_URL=redis://:pw@redis`',
      'x&TOKEN_SECRET=${TOKEN_SECRET}abc',
      // A glued backtick opens a substitution that joins the value (#126 security S1).
      'TOKEN_SECRET=${TOKEN_SECRET}`echo abc`',
      'TOKEN_SECRET_PREVIOUS=${TOKEN_SECRET_PREVIOUS}`echo abc`',
      'REDIS_URL=${REDIS_URL}`echo abc`',
      'TOKEN_SECRET="$(openssl rand -base64 32)"`echo abc`',
      '`TOKEN_SECRET=${TOKEN_SECRET}`',
      // A `case` arm's `)` starts an assignment too (#126 security S3).
      'a)TOKEN_SECRET=abc;;',
      'a)TOKEN_SECRET_PREVIOUS=abc;;',
      'a) REDIS_URL=redis://:pw@redis;;',
      // Only plain flags inside the openssl token (#126 N3).
      'TOKEN_SECRET="$(openssl rand -base64 32; echo abc)"',
      'TOKEN_SECRET_PREVIOUS="$(openssl rand -base64 32; echo abc)"',
      'REDIS_URL="$(openssl rand -base64 32; echo abc)"',
      'TOKEN_SECRET="$(openssl rand -base64 32 && echo abc)"',
      'TOKEN_SECRET="$(openssl rand -base64 32 $(echo abc))"',
      'TOKEN_SECRET="$(openssl rand -base64 32 | tr -d x)"',
      'TOKEN_SECRET="$(openssl rand -base64 32 `echo abc`)"',
      // Unterminated, so flagged; must also finish fast.
      'TOKEN_SECRET="$(openssl rand ' + ' '.repeat(100_000),
      '        - name: TOKEN_SECRET\n          value: abc',
      "        - name: 'REDIS_URL'\n          value: redis://:pw@redis",
      '        - name: TOKEN_SECRET_PREVIOUS\n          value: ${TOKEN_SECRET_PREVIOUS}',
    ]) {
      expect(literalSecrets(bad), bad).toHaveLength(1);
    }
    for (const ok of [
      '    TOKEN_SECRET: ${TOKEN_SECRET}',
      '    TOKEN_SECRET: "${TOKEN_SECRET}"',
      '    TOKEN_SECRET: ${TOKEN_SECRET?set it}',
      '    environment: { TOKEN_SECRET: ${TOKEN_SECRET:?set it} }',
      '        export TOKEN_SECRET &&',
      'TOKEN_SECRET="$(openssl rand -base64 32)" \\',
      'TOKEN_SECRET=${TOKEN_SECRET} \\',
      'x&TOKEN_SECRET=${TOKEN_SECRET}',
      'TOKEN_SECRET=${TOKEN_SECRET}& node dist/index.js',
      'a)TOKEN_SECRET=${TOKEN_SECRET};;',
      'TOKEN_SECRET="$(openssl rand -hex 32)"',
      `printf 'TOKEN_SECRET=%s\\n' "$(openssl rand -base64 32)" > "$HOME/sync-server.env"`,
      '    environment: [TOKEN_SECRET=${TOKEN_SECRET}]',
      '    environment: [TOKEN_SECRET=${TOKEN_SECRET}, SYNC_CONFIG_PATH=/x]',
      '    TOKEN_SECRET: ${TOKEN_SECRET:?set it}  # required',
      'cd /srv && TOKEN_SECRET="$$(cat /run/secrets/s)" &&',
      '      TOKEN_SECRET_FILE: /run/secrets/sync_token_secret',
      '      REDIS_URL_FILE: /run/secrets/redis_url',
      'env TOKEN_SECRET_FILE=/run/secrets/s node',
      'readonly TOKEN_SECRET',
      '    environment: [TOKEN_SECRET=${TOKEN_SECRET},SYNC_CONFIG_PATH=/x]',
      '      - TOKEN_SECRET=${TOKEN_SECRET}  # from the env file',
      'TOKEN_SECRET=${TOKEN_SECRET} && node dist/index.js',
      'cd /srv; TOKEN_SECRET="$$(cat /run/secrets/s)"; node dist/index.js',
      'export A=1 TOKEN_SECRET=${TOKEN_SECRET}',
      '(TOKEN_SECRET="$(openssl rand -base64 32)")',
      'TOKEN_SECRET=${TOKEN_SECRET} | cat',
      'declare -x TOKEN_SECRET_FILE=/run/secrets/s',
      'sudo env -i TOKEN_SECRET_FILE=/run/secrets/s node dist/index.js',
      '    # set TOKEN_SECRET: first, then start it',
      'EnvironmentFile=/etc/sync-server.env',
      'Environment=TOKEN_SECRET_FILE=/run/secrets/s',
      '        - name: TOKEN_SECRET_FILE\n          value: /run/secrets/s',
      '        - name: TOKEN_SECRET\n          valueFrom:',
    ]) {
      expect(literalSecrets(ok), ok).toEqual([]);
    }
    // Many keys on one line: linear, not one rest-of-line scan per key (#59).
    const manyKeys = '{ ' + 'TOKEN_SECRET: ${TOKEN_SECRET}, '.repeat(30_000) + '}';
    const started = Date.now();
    expect(literalSecrets(manyKeys)).toEqual([]);
    expect(literalSecrets('{ ' + 'TOKEN_SECRET: ${x:? , '.repeat(30_000))).toHaveLength(30_000);
    expect(literalSecrets('x' + '&TOKEN_SECRET=${x}'.repeat(30_000))).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('passes no secret with -e, --env, --build-arg, ENV or ARG in any example', () => {
    expect(blocks.length).toBeGreaterThan(5);
    for (const block of blocks) {
      expect(secretOnCommandLine(block), block).toBeNull();
      expect(secretInImage(block), block).toBeNull();
    }
  });

  it('sets no secret to a literal value in any example', () => {
    expect(blocks.some((block) => block.includes('/run/secrets/sync_token_secret'))).toBe(true);
    for (const block of blocks) {
      expect(literalSecrets(block), block).toEqual([]);
    }
  });

  it('documents the env file, its exposure, the secret file and the missing _FILE variant', () => {
    const section = guide.slice(guide.indexOf('## Token secret'), guide.indexOf('## Timers'));
    expect(section).toMatch(/^### Passing secrets to the container$/m);
    for (const text of [
      '--env-file',
      'docker inspect',
      '600',
      'TOKEN_SECRET_FILE',
      '/run/secrets/',
    ]) {
      expect(section, text).toContain(text);
    }
  });
});

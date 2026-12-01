import { isAlias, isMap, isScalar, isSeq, parseAllDocuments, visit } from 'yaml';
import type { Document, YAMLMap } from 'yaml';

/**
 * The ci.yml policy of ADR 0026 (#56): what `.github/workflows/ci.yml` may
 * be triggered by and which token it may get, checked on the parsed YAML
 * instead of a line scan. Fails closed: anything the check doesn't fully
 * understand (directives, anchors, aliases, merge keys, tags, non-string
 * keys, unknown keys, unexpected shapes) is a violation.
 *
 * C9 (#134): no `secrets` context in any expression, in any form
 * (`secrets.X`, `secrets['X']`, `toJSON(secrets)`, any case), so the
 * workflow can't read or leak secrets once CI resumes.
 */

/** First line of the comment that marks the paused state of ADR 0018. */
export const PAUSE_MARKER = '# CI paused (#54):';

const TOP_LEVEL_KEYS = [
  'name',
  'run-name',
  'on',
  'permissions',
  'env',
  'defaults',
  'concurrency',
  'jobs',
];
const TRIGGERS = ['push', 'pull_request', 'workflow_dispatch'];
/**
 * Job keys that widen the token or run another workflow with secrets
 * (`permissions`, and reusable-workflow calls: `uses`, `secrets: inherit`;
 * security advisory A1, accepted at Gate 2).
 */
const FORBIDDEN_JOB_KEYS = ['permissions', 'uses', 'secrets'];

const PARSE_OPTIONS = { version: '1.2', uniqueKeys: true, strict: true } as const;
const CORE_TAGS = { '!!': 'tag:yaml.org,2002:' };

/** Lines of a file checked out with LF or CRLF endings (A3). */
function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

/**
 * Every violation of the ci.yml policy (ADR 0026, security C1-C7), one
 * human-readable message each; `[]` only when every rule was checked and
 * passed.
 */
export function workflowPolicyViolations(workflow: string): string[] {
  // C2: no %YAML (1.1 turns `on` into `true` and `<<` into a merge) or %TAG.
  if (lines(workflow).some((line) => line.startsWith('%'))) {
    return ['directive: %YAML and %TAG directives are not allowed'];
  }

  // C1: exactly one YAML 1.2 document, no errors and no warnings.
  const documents = parseAllDocuments(workflow, PARSE_OPTIONS);
  if (documents.length !== 1) {
    return [`document: expected exactly one YAML document, found ${String(documents.length)}`];
  }
  const doc = documents[0] as Document;
  const parseProblems = [...doc.errors, ...doc.warnings].map(
    (problem) => `parse: ${problem.code}: ${problem.message.split(/\r?\n/)[0] ?? ''}`,
  );
  if (parseProblems.length > 0) return parseProblems;
  if (doc.directives?.yaml.explicit === true || !sameTags(doc.directives?.tags ?? {})) {
    return ['directive: %YAML and %TAG directives are not allowed'];
  }

  // C3: nothing GitHub's parser might read differently.
  const ambiguous = ambiguityViolations(doc);
  if (ambiguous.length > 0) return ambiguous;

  // C9: no secrets context in any expression (#134). Collected before any
  // shape check so no later early return can skip it.
  const violations = secretsContextViolations(doc);

  const root = doc.contents;
  if (!isMap(root)) return ['top level: the workflow must be a mapping', ...violations];

  // C4: known top-level keys only; on, permissions and jobs are required.
  for (const key of mapKeys(root)) {
    if (!TOP_LEVEL_KEYS.includes(key)) violations.push(`top level: key '${key}' is not allowed`);
  }
  violations.push(...triggerViolations(workflow, root.get('on', true)));
  violations.push(...permissionsViolations(root.get('permissions', true)));
  violations.push(...jobsViolations(root.get('jobs', true)));
  return violations;
}

function sameTags(tags: Record<string, string>): boolean {
  const names = Object.keys(tags);
  return names.length === 1 && tags['!!'] === CORE_TAGS['!!'];
}

/**
 * Tags, anchors and aliases on any node (keys and collections too, L3),
 * and every mapping key a plain string: no 1.1 booleans, no `<<` merge key,
 * no null or collection keys (M1).
 */
function ambiguityViolations(doc: Document): string[] {
  const violations: string[] = [];
  visit(doc, (_key, node) => {
    if (isAlias(node)) {
      violations.push(`alias: '*${node.source}' is not allowed`);
      return;
    }
    if (isScalar(node) || isMap(node) || isSeq(node)) {
      if (node.tag !== undefined) violations.push(`tag: '${node.tag}' is not allowed`);
      if (node.anchor !== undefined) violations.push(`anchor: '&${node.anchor}' is not allowed`);
    }
    if (isMap(node)) {
      for (const pair of node.items) {
        const key: unknown = pair.key;
        if (!isScalar(key) || typeof key.value !== 'string') {
          violations.push(`key: mapping key ${describe(key)} is not a string`);
        } else if (key.value === '<<') {
          violations.push("merge key: '<<' is not allowed");
        }
      }
    }
  });
  return violations;
}

function describe(key: unknown): string {
  if (isScalar(key)) return `'${String(key.value)}' (${typeof key.value})`;
  if (key === null || key === undefined) return '(empty)';
  return '(a collection)';
}

/** Keys of a mapping already checked to have only string scalar keys. */
function mapKeys(map: YAMLMap): string[] {
  return map.items.map((pair) => (isScalar(pair.key) ? String(pair.key.value) : ''));
}

/**
 * C5: triggers from the parsed `on` only, from the allowlist, in one of the
 * two ADR 0018 states. The commented-trigger scan can only add failures.
 */
function triggerViolations(workflow: string, on: unknown): string[] {
  let triggers: string[];
  if (isScalar(on) && typeof on.value === 'string') {
    triggers = [on.value];
  } else if (isSeq(on)) {
    triggers = [];
    for (const item of on.items) {
      if (!isScalar(item) || typeof item.value !== 'string') {
        return ['on: every trigger in the list must be a string'];
      }
      triggers.push(item.value);
    }
  } else if (isMap(on)) {
    triggers = mapKeys(on);
  } else {
    return ['on: missing, or not a string, a list or a mapping of triggers'];
  }

  const violations = triggers
    .filter((trigger) => !TRIGGERS.includes(trigger))
    .map((trigger) => `on: trigger '${trigger}' is not allowed (only ${TRIGGERS.join(', ')})`);

  if (lines(workflow).some((line) => line.startsWith(PAUSE_MARKER))) {
    if (triggers.length !== 1 || triggers[0] !== 'workflow_dispatch') {
      violations.push(
        `on: paused (${PAUSE_MARKER} present), so the only trigger must be workflow_dispatch`,
      );
    }
    const commented = commentedTriggers(workflow);
    for (const trigger of ['push', 'pull_request']) {
      if (!commented.includes(trigger)) {
        violations.push(`on: paused, so '  # ${trigger}:' must stay under on: to resume from`);
      }
    }
  } else {
    for (const trigger of ['push', 'pull_request']) {
      if (!triggers.includes(trigger)) {
        violations.push(`on: active (no ${PAUSE_MARKER}), so '${trigger}' must be a trigger`);
      }
    }
  }
  return violations;
}

/**
 * The `  # key:` lines of the `on:` block, which ends at the next column-0
 * line that is not empty and not a comment.
 */
function commentedTriggers(workflow: string): string[] {
  const all = lines(workflow);
  const start = all.findIndex((line) => /^on:\s*$/.test(line));
  if (start === -1) return [];
  const commented: string[] = [];
  for (const line of all.slice(start + 1)) {
    if (line !== '' && !/^[ #]/.test(line)) break;
    const key = /^ {2}# ([a-z_]+):/.exec(line)?.[1];
    if (key) commented.push(key);
  }
  return commented;
}

/** C6: top-level permissions is exactly `contents: read`, checked on the AST. */
function permissionsViolations(permissions: unknown): string[] {
  const expected = 'permissions: must be exactly { contents: read }';
  if (!isMap(permissions) || permissions.items.length !== 1) return [expected];
  const [pair] = permissions.items;
  const key: unknown = pair?.key;
  const value: unknown = pair?.value;
  const ok = isScalar(key) && key.value === 'contents' && isScalar(value) && value.value === 'read';
  return ok ? [] : [expected];
}

/** C4, C6 and A1: jobs is a non-empty mapping of mappings, none widening the token. */
function jobsViolations(jobs: unknown): string[] {
  if (!isMap(jobs) || jobs.items.length === 0) {
    return ['jobs: missing, or not a non-empty mapping of jobs'];
  }
  const violations: string[] = [];
  for (const pair of jobs.items) {
    const name = isScalar(pair.key) ? String(pair.key.value) : '?';
    const job: unknown = pair.value;
    if (!isMap(job)) {
      violations.push(`jobs: job '${name}' is not a mapping`);
      continue;
    }
    for (const key of mapKeys(job)) {
      if (FORBIDDEN_JOB_KEYS.includes(key)) {
        violations.push(`${key}: job '${name}' may not have a '${key}' key`);
      }
    }
  }
  return violations;
}

/** Start of a GitHub expression. */
const EXPRESSION_START = '${{';
/**
 * The `secrets` context as a whole identifier, in any case. `u` makes the
 * `i` fold Unicode too (U+017F long s matches `s`, security R3). Fixed
 * literal with single-character lookarounds and no quantifiers: linear.
 */
const SECRETS_TOKEN = /(?<![A-Za-z0-9_-])secrets(?![A-Za-z0-9_-])/iu;
const SNIPPET_LENGTH = 60;

/**
 * C9 (#134, security R1-R4): every string scalar, key or value, at any
 * depth, is scanned from its first `${{` to its end, without looking for
 * the closing `}}` (GitHub skips `}}` inside string literals, so span
 * matching leaves gaps). The whole value of any `if` key (any case, any
 * depth) is scanned too, since GitHub evaluates `if:` without `${{ }}`.
 */
function secretsContextViolations(doc: Document): string[] {
  const violations: string[] = [];
  const check = (text: string): void => {
    const match = SECRETS_TOKEN.exec(text);
    if (match) {
      const start = Math.max(0, match.index - SNIPPET_LENGTH / 2);
      const snippet = text.slice(start, start + SNIPPET_LENGTH);
      violations.push(
        `secrets: the secrets context is not allowed in an expression ('${snippet}')`,
      );
    }
  };
  visit(doc, {
    Pair(_key, pair) {
      const key: unknown = pair.key;
      if (!isScalar(key) || typeof key.value !== 'string' || !/^if$/i.test(key.value)) return;
      const value: unknown = pair.value;
      if (isScalar(value)) {
        if (typeof value.value === 'string') check(value.value);
      } else if (value !== null && value !== undefined) {
        violations.push(`if: '${key.value}' must be a single expression, not a collection`);
      }
    },
    Scalar(_key, node) {
      if (typeof node.value !== 'string') return;
      const text = node.value;
      const first = text.indexOf(EXPRESSION_START);
      if (first === -1) return;
      check(text.slice(first));
      // Extra signal only (R1): nothing above depends on finding `}}`.
      if (text.lastIndexOf('}}') < text.lastIndexOf(EXPRESSION_START)) {
        violations.push(`expression: unterminated '${EXPRESSION_START}'`);
      }
    },
  });
  return violations;
}

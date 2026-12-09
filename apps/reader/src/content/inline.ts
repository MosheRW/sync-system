import { FLAG_ID_PATTERN } from './schema-v2.js';

// Inline emphasis in content schema v3 (ADR 0037 A1, #186). Pure module,
// also compiled for the Node server and the authoring aid: the validator,
// the renderer and the aid share this one parser (security E9).
//
// Security (E2, E4, E5): one forward scan over char codes, no recursion and
// no regular expression over the text (the note-ID pattern runs only on at
// most 32 characters, after the length check). The opener stack holds at
// most two entries, so the tree is at most three levels deep (strong, em,
// leaf). Nodes are object literals with fixed keys; no key or `kind` comes
// from the text. Text leaves are slices of the input between markers (L2).

export type InlineNode =
  | { kind: 'text'; text: string }
  /** Never contains a `strong`. */
  | { kind: 'strong'; children: InlineNode[] }
  /** Never contains an `em`. */
  | { kind: 'em'; children: InlineNode[] }
  /** `[^id]`: rendered as its source text until #184 (ADR 0038). */
  | { kind: 'note'; id: string; source: string };

export type InlineIssueCode = 'unclosed-bold' | 'unclosed-italic' | 'dangling-escape' | 'long-run';

export interface InlineIssue {
  code: InlineIssueCode;
  /** UTF-16 offset of the marker in the parsed string. */
  offset: number;
}

export interface InlineParse {
  nodes: InlineNode[];
  /** In offset order; empty for a well-formed string. */
  issues: InlineIssue[];
}

/** The note-ID shape (ADR 0037 D1): the flag-ID shape of ADR 0028. */
export const NOTE_ID_PATTERN: RegExp = FLAG_ID_PATTERN;
export const NOTE_ID_MAX_LENGTH = 32;

const STAR = 0x2a; // *
const BACKSLASH = 0x5c; // \
const OPEN_BRACKET = 0x5b; // [
const CLOSE_BRACKET = 0x5d; // ]
const CARET = 0x5e; // ^

/**
 * The characters JavaScript's `\s` matches (ECMA-262 WhiteSpace and
 * LineTerminator), as a code test instead of a regular expression. A test
 * pins it to `/\s/u` over the whole BMP.
 */
export function isWhitespaceCode(code: number): boolean {
  if (code <= 0x20) return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  if (code < 0xa0) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

type FrameKind = 'strong' | 'em' | 'both';

/** An open run: its kind, where its marker starts and how many asterisks it holds. */
interface Frame {
  kind: FrameKind;
  offset: number;
  marker: number;
  children: InlineNode[];
}

function pushText(into: InlineNode[], text: string): void {
  if (text.length === 0) return;
  const last = into[into.length - 1];
  if (last !== undefined && last.kind === 'text') {
    into[into.length - 1] = { kind: 'text', text: last.text + text };
  } else {
    into.push({ kind: 'text', text });
  }
}

function pushNode(into: InlineNode[], node: InlineNode): void {
  if (node.kind === 'text') pushText(into, node.text);
  else into.push(node);
}

/** An opener that never closed: its asterisks become text, its contents stay. */
function flatten(frame: Frame, into: InlineNode[]): void {
  pushText(into, '*'.repeat(frame.marker));
  for (const child of frame.children) pushNode(into, child);
}

const wantsEm = (length: number) => length === 1 || length === 3;
const wantsStrong = (length: number) => length === 2 || length === 3;

function holdsEm(frame: Frame): boolean {
  return frame.kind === 'em' || frame.kind === 'both';
}

function holdsStrong(frame: Frame): boolean {
  return frame.kind === 'strong' || frame.kind === 'both';
}

/** The length of a `[^id]` marker starting at `at`, or 0 when there is none. */
function noteLength(text: string, at: number): number {
  if (text.charCodeAt(at + 1) !== CARET) return 0;
  const start = at + 2;
  // Bounded look-ahead (E4): at most 33 characters, or up to the `]`.
  const stop = Math.min(text.length, start + NOTE_ID_MAX_LENGTH + 1);
  let end = start;
  while (end < stop && text.charCodeAt(end) !== CLOSE_BRACKET) end++;
  if (end >= stop || text.charCodeAt(end) !== CLOSE_BRACKET) return 0;
  const length = end - start;
  // Length first, then the anchored, bounded pattern (D1).
  if (length < 1 || length > NOTE_ID_MAX_LENGTH) return 0;
  if (!NOTE_ID_PATTERN.test(text.slice(start, end))) return 0;
  return end + 1 - at;
}

/**
 * Parses one rich-text string (ADR 0037 A1). Never throws, for any string
 * (lone surrogates and `\0` included). Work and memory are linear in the
 * string's length. Malformed markers are kept as literal text and reported
 * in `issues`.
 */
export function parseInline(text: string): InlineParse {
  const root: InlineNode[] = [];
  const stack: Frame[] = [];
  const issues: InlineIssue[] = [];
  const length = text.length;
  const top = (): InlineNode[] => stack[stack.length - 1]?.children ?? root;

  // Text since the last marker; flushed as one slice (L2).
  let textStart = 0;
  const flush = (end: number) => {
    if (end > textStart) pushText(top(), text.slice(textStart, end));
  };

  let i = 0;
  while (i < length) {
    const code = text.charCodeAt(i);

    if (code === BACKSLASH) {
      const next = text.charCodeAt(i + 1);
      if (i + 1 >= length) {
        // A literal `\` that escapes nothing.
        issues.push({ code: 'dangling-escape', offset: i });
        i++;
      } else if (next === STAR || next === BACKSLASH || next === OPEN_BRACKET) {
        // The escaped character becomes ordinary text (the `\` is dropped).
        flush(i);
        textStart = i + 1;
        i += 2;
      } else {
        // `\` + any other character: a literal `\`; the next one is read normally.
        i++;
      }
      continue;
    }

    if (code === OPEN_BRACKET) {
      const note = noteLength(text, i);
      if (note > 0) {
        flush(i);
        const source = text.slice(i, i + note);
        top().push({ kind: 'note', id: source.slice(2, -1), source });
        i += note;
        textStart = i;
      } else {
        i++;
      }
      continue;
    }

    if (code !== STAR) {
      i++;
      continue;
    }

    // A run: the maximal sequence of unescaped asterisks.
    const start = i;
    let end = i;
    while (end < length && text.charCodeAt(end) === STAR) end++;
    const run = end - start;
    i = end;

    if (run >= 4) {
      issues.push({ code: 'long-run', offset: start });
      continue; // literal, stays in the current text slice
    }

    const canClose = start > 0 && !isWhitespaceCode(text.charCodeAt(start - 1));
    const canOpen = end < length && !isWhitespaceCode(text.charCodeAt(end));

    // Close: the innermost open frame holding a wanted kind.
    let target = -1;
    if (canClose) {
      for (let f = stack.length - 1; f >= 0; f--) {
        const frame = stack[f]!;
        if ((wantsEm(run) && holdsEm(frame)) || (wantsStrong(run) && holdsStrong(frame))) {
          target = f;
          break;
        }
      }
    }

    if (target >= 0) {
      flush(start);
      // Frames above the target are dropped: their opener becomes text.
      while (stack.length - 1 > target) {
        const dropped = stack.pop()!;
        flatten(dropped, top());
      }
      let used = closeTop(stack, root, run);
      // A run of 3 closes every open kind it wants (innermost first).
      if (run === 3 && used < 3) used += closeTop(stack, root, 3 - used, true);
      textStart = start + used; // unused asterisks stay literal
      continue;
    }

    const anyWantedOpen = stack.some(
      (frame) => (wantsEm(run) && holdsEm(frame)) || (wantsStrong(run) && holdsStrong(frame)),
    );
    if (canOpen && !anyWantedOpen) {
      flush(start);
      const kind: FrameKind = run === 1 ? 'em' : run === 2 ? 'strong' : 'both';
      stack.push({ kind, offset: start, marker: run, children: [] });
      textStart = end;
    }
    // Otherwise the run is literal and stays in the current text slice.
  }

  flush(length);
  // End of the string: every opener still open becomes text (A1 rule 4).
  while (stack.length > 0) {
    const frame = stack.pop()!;
    issues.push({
      code: frame.kind === 'em' ? 'unclosed-italic' : 'unclosed-bold',
      offset: frame.offset,
    });
    flatten(frame, top());
  }
  issues.sort((a, b) => a.offset - b.offset);
  return { nodes: root, issues };
}

/**
 * Closes the top frame with a run of `run` asterisks (1 = em, 2 = strong,
 * 3 = both) and returns how many asterisks it used. With `onlyIfWanted` the
 * top frame closes only when it holds a kind the run wants (the rest of a
 * run of 3). The closed node goes to the frame below, or to `root`.
 */
function closeTop(stack: Frame[], root: InlineNode[], run: number, onlyIfWanted = false): number {
  const frame = stack[stack.length - 1];
  if (frame === undefined) return 0;
  if (
    onlyIfWanted &&
    !((wantsEm(run) && holdsEm(frame)) || (wantsStrong(run) && holdsStrong(frame)))
  ) {
    return 0;
  }
  stack.pop();
  const into = stack[stack.length - 1]?.children ?? root;

  if (frame.kind === 'both') {
    // The first closer fixes the order of a run of 3 (A1 rule 3).
    if (run === 3) {
      // `***a***`: strong(em(a)).
      into.push({ kind: 'strong', children: [{ kind: 'em', children: frame.children }] });
      return 3;
    }
    if (run === 1) {
      // `*` closes first: em inside strong; the strong stays open.
      stack.push({
        kind: 'strong',
        offset: frame.offset,
        marker: 2,
        children: [{ kind: 'em', children: frame.children }],
      });
      return 1;
    }
    // `**` closes first: strong inside em; the em stays open.
    stack.push({
      kind: 'em',
      offset: frame.offset,
      marker: 1,
      children: [{ kind: 'strong', children: frame.children }],
    });
    return 2;
  }

  if (frame.kind === 'em') {
    into.push({ kind: 'em', children: frame.children });
    return 1;
  }
  into.push({ kind: 'strong', children: frame.children });
  return 2;
}

// Plain text, splitting and messages. These recurse only over parser
// output, which is at most three levels deep (E5).

/** The text leaves in order (A1 "plain text"); a note adds nothing. */
export function plainTextOf(nodes: readonly InlineNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') out += node.text;
    else if (node.kind !== 'note') out += plainTextOf(node.children);
  }
  return out;
}

/**
 * Splits a tree at an offset in its plain text, keeping its structure on
 * both sides: `strong(ab cd)` at 2 -> `[strong(ab)]`, `[strong( cd)]`. A
 * note exactly at the offset stays on the left (with the word before it),
 * except at offset 0. Empty elements are left out. `onPart` is told which
 * element each new part of a split element came from (the renderer keeps
 * the whole element's script class on both parts).
 */
export function splitAtPlainOffset(
  nodes: readonly InlineNode[],
  at: number,
  onPart?: (part: InlineNode, from: InlineNode) => void,
): [InlineNode[], InlineNode[]] {
  const left: InlineNode[] = [];
  const right: InlineNode[] = [];
  let pos = 0;
  for (const node of nodes) {
    if (node.kind === 'note') {
      (pos < at || (pos === at && at > 0) ? left : right).push(node);
      continue;
    }
    if (node.kind === 'text') {
      const end = pos + node.text.length;
      if (end <= at) left.push(node);
      else if (pos >= at) right.push(node);
      else {
        left.push({ kind: 'text', text: node.text.slice(0, at - pos) });
        right.push({ kind: 'text', text: node.text.slice(at - pos) });
      }
      pos = end;
      continue;
    }
    const size = plainTextOf(node.children).length;
    // An element with no plain text (a note only) follows the note rule.
    const goesLeft = size === 0 ? pos < at || (pos === at && at > 0) : pos + size <= at;
    if (goesLeft) left.push(node);
    else if (pos >= at) right.push(node);
    else {
      const [a, b] = splitAtPlainOffset(node.children, at - pos, onPart);
      for (const [side, children] of [
        [left, a],
        [right, b],
      ] as const) {
        if (children.length === 0) continue;
        const part: InlineNode = { kind: node.kind, children };
        onPart?.(part, node);
        side.push(part);
      }
    }
    pos += size;
  }
  return [left, right];
}

/**
 * The first word (#123 design 4.3) on a tree: cut at the first whitespace of
 * the plain text; a one-word text is all first word.
 */
export function firstWordSplit(
  nodes: readonly InlineNode[],
  onPart?: (part: InlineNode, from: InlineNode) => void,
): [InlineNode[], InlineNode[]] {
  const plain = plainTextOf(nodes);
  let at = 0;
  while (at < plain.length && !isWhitespaceCode(plain.charCodeAt(at))) at++;
  if (at >= plain.length) return [[...nodes], []];
  return splitAtPlainOffset(nodes, at, onPart);
}

/** The 1-based code-point position of a UTF-16 offset, for messages. */
export function codePointPosition(text: string, offset: number): number {
  let position = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    const code = text.charCodeAt(i);
    // A high surrogate followed by a low one is one code point.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < end) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    position++;
  }
  return position;
}

/**
 * The author-facing text of an issue (design 6), shared by the validator and
 * the authoring aid. Constant text and a number only: never file text (E7).
 */
export function inlineIssueMessage(code: InlineIssueCode, position: number): string {
  const n = String(Math.trunc(position));
  switch (code) {
    case 'unclosed-bold':
      return `"**" at character ${n} is never closed. Close it with "**", or write \\*\\* for literal asterisks.`;
    case 'unclosed-italic':
      return `"*" at character ${n} is never closed. Close it with "*", or write \\* for a literal asterisk.`;
    case 'dangling-escape':
      return '"\\" at the end of the text escapes nothing. Remove it, or write \\* for a literal asterisk.';
    case 'long-run':
      return `"****" at character ${n}: use at most three asterisks, or write \\* for each literal one.`;
  }
}

/** True when a parse holds emphasis (a `strong` or `em` node at any depth). */
export function hasEmphasis(nodes: readonly InlineNode[]): boolean {
  for (const node of nodes) {
    if (node.kind === 'strong' || node.kind === 'em') return true;
  }
  return false;
}

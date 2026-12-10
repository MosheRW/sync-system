import { type ReactNode, useMemo } from 'react';
import { type InlineNode, firstWordSplit, parseInline, plainTextOf } from '../content/inline.js';
import { firstStrongScript } from '../direction/first-strong.js';
import styles from './Inline.module.css';

// Inline emphasis (#186, ADR 0037): a parsed tree rendered as React text
// children and two constant elements. Security E1: no HTML string, no
// `dangerouslySetInnerHTML`, no ref DOM writes, no attribute taken from the
// text; class names are module constants and keys are indexes.

const LINE_BREAKS = /\r\n?/g;

/** Is an `em` node's "italic" the colour-only cursive style (design 4.2, D4)? */
export type CursiveOf = (em: InlineNode) => boolean;

/** A `[^id]` marker node (ADR 0037 D1, ADR 0038). */
export type NoteNode = Extract<InlineNode, { kind: 'note' }>;

/**
 * Renders a note marker (#184). Absent: the marker is literal text, as in
 * note text, where no link is allowed (security N6).
 */
export type RenderNote = (node: NoteNode, key: number) => ReactNode;

/**
 * The script class of an `em` from its whole plain text: a cursive joining
 * script, or no letter in an Arabic block (`lang` primary subtag `ar`).
 */
export function isCursiveEm(em: InlineNode, lang: string | undefined): boolean {
  if (em.kind !== 'em') return false;
  const script = firstStrongScript(plainTextOf(em.children));
  if (script !== null) return script === 'cursive';
  return (lang ?? '').split('-')[0]!.toLowerCase() === 'ar';
}

/**
 * The parse of a rich-text string, line breaks normalised. Issues are
 * ignored here: broken markers render as literal text and this never throws
 * (E9); validation refuses such a v3 book before it is shown.
 */
export function richText(text: string): InlineNode[] {
  return parseInline(text.replace(LINE_BREAKS, '\n')).nodes;
}

/** Parses once per string, not on every re-render (E6). */
export function useRichText(text: string): InlineNode[] {
  return useMemo(() => richText(text), [text]);
}

function render(
  nodes: readonly InlineNode[],
  cursiveOf: CursiveOf,
  renderNote: RenderNote | undefined,
): ReactNode[] {
  // Recursion over parser output only: at most three levels (E5).
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'note':
        // The page text's marker (#184); literal source everywhere else.
        return renderNote === undefined ? node.source : renderNote(node, index);
      case 'strong':
        return (
          <strong key={index} className={styles.strong}>
            {render(node.children, cursiveOf, renderNote)}
          </strong>
        );
      case 'em':
        return (
          <em
            key={index}
            className={cursiveOf(node) ? `${styles.em} ${styles.emCursive}` : styles.em}
          >
            {render(node.children, cursiveOf, renderNote)}
          </em>
        );
    }
  });
}

export interface InlineTextProps {
  nodes: readonly InlineNode[];
  /** The block's effective language, for an `em` with no letter (design 4.2). */
  lang: string | undefined;
  /** Overrides the script class of some `em` nodes (both parts of a split one). */
  cursiveOf?: CursiveOf | undefined;
  /** Page text only: draws `[^id]` markers as note links (#184). */
  renderNote?: RenderNote | undefined;
}

/** Nodes -> React text and `<strong>`/`<em>` elements (architecture 4.4). */
export function InlineText({ nodes, lang, cursiveOf, renderNote }: InlineTextProps) {
  return <>{render(nodes, cursiveOf ?? ((em) => isCursiveEm(em, lang)), renderNote)}</>;
}

/**
 * The first word on the tree (architecture 4.5): the left part goes into the
 * first-word span, the rest follows. A split `em` keeps the script class of
 * the whole run on both parts (architecture 4.3).
 */
export function useFirstWordSplit(
  nodes: readonly InlineNode[],
  lang: string | undefined,
): { first: InlineNode[]; rest: InlineNode[]; cursiveOf: CursiveOf } {
  return useMemo(() => {
    const whole = new WeakMap<InlineNode, boolean>();
    const [first, rest] = firstWordSplit(nodes, (part, from) => {
      whole.set(part, whole.get(from) ?? isCursiveEm(from, lang));
    });
    const cursiveOf: CursiveOf = (em) => whole.get(em) ?? isCursiveEm(em, lang);
    return { first, rest, cursiveOf };
  }, [nodes, lang]);
}

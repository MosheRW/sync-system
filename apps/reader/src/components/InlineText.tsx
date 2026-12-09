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

function render(nodes: readonly InlineNode[], cursiveOf: CursiveOf): ReactNode[] {
  // Recursion over parser output only: at most three levels (E5).
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'note':
        // #184 replaces this branch with the note reference.
        return node.source;
      case 'strong':
        return (
          <strong key={index} className={styles.strong}>
            {render(node.children, cursiveOf)}
          </strong>
        );
      case 'em':
        return (
          <em
            key={index}
            className={cursiveOf(node) ? `${styles.em} ${styles.emCursive}` : styles.em}
          >
            {render(node.children, cursiveOf)}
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
}

/** Nodes -> React text and `<strong>`/`<em>` elements (architecture 4.4). */
export function InlineText({ nodes, lang, cursiveOf }: InlineTextProps) {
  return <>{render(nodes, cursiveOf ?? ((em) => isCursiveEm(em, lang)))}</>;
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

import type { ContentDocument, Direction, Page } from '../content/schema.js';
import type { DisplayOptions, VerseBlockV2 } from '../content/schema-v2.js';
import { effectiveOption } from '../direction/effective.js';
import readingStyles from './ReadingScreen.module.css';
import styles from './Verses.module.css';

/**
 * Between the two halves of a verse (design 4.4): no-break space, en dash,
 * space. The no-break space keeps the dash on the line that ends part A.
 */
export const VERSE_SEPARATOR = String.fromCharCode(0x00a0, 0x2013, 0x0020);

const LINE_BREAKS = /\r\n?/g;
const FIRST_WHITESPACE = /\s/u;

function normalise(text: string): string {
  return text.replace(LINE_BREAKS, '\n');
}

/**
 * The first word of a verse (design 4.3): the run up to the first
 * whitespace; a one-word text is all first word.
 */
export function splitFirstWord(text: string): [string, string] {
  const at = text.search(FIRST_WHITESPACE);
  return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at)];
}

function Text({ text, firstWord }: { text: string; firstWord: boolean }) {
  if (!firstWord) return <>{text}</>;
  const [first, rest] = splitFirstWord(text);
  return (
    <>
      <span className={styles.firstWord}>{first}</span>
      {rest}
    </>
  );
}

export interface VerseBlockProps {
  doc: ContentDocument;
  page: Page;
  block: VerseBlockV2;
  dir: Direction;
  lang: string | undefined;
  index?: number | undefined;
}

/**
 * A verse (design 4.1-4.5, ADR 0028): one `<p>` in the verse's direction;
 * the label, each half and the text are their own isolates in that
 * direction. Every value is a React text child (AC13); quote marks come from
 * CSS only, so they are not in the text (AC8).
 */
export function VerseBlock({ doc: document, page, block, dir, lang, index }: VerseBlockProps) {
  // A verse only exists in a v2 document; a v1 one has no display options.
  const doc = document as DisplayOptions;
  const quoted = effectiveOption(doc, page, block, 'quoteMarks');
  const justify = effectiveOption(doc, page, block, 'justify');
  const hasLabel = block.label !== undefined;
  // Only without a label (AC7).
  const firstWord = !hasLabel && effectiveOption(doc, page, block, 'firstWordEmphasis');

  const className = [readingStyles.block, styles.verse, justify ? styles.justify : '']
    .filter(Boolean)
    .join(' ');

  return (
    <p className={className} dir={dir} lang={lang} data-block-index={index}>
      {hasLabel ? (
        <>
          <bdi className={styles.label} dir={dir}>
            {block.label!.replace(/\s*[\r\n]+\s*/g, ' ')}
          </bdi>{' '}
        </>
      ) : null}
      {/* The verse text (A, separator, B): quote marks go around it, not the label. */}
      <span className={quoted ? styles.quoted : undefined}>
        {block.parts !== undefined ? (
          <>
            <bdi dir={dir}>
              <Text text={normalise(block.parts[0])} firstWord={firstWord} />
            </bdi>
            <span className={styles.separator}>{VERSE_SEPARATOR}</span>
            <bdi dir={dir}>{normalise(block.parts[1])}</bdi>
          </>
        ) : (
          <Text text={normalise(block.text ?? '')} firstWord={firstWord} />
        )}
      </span>
    </p>
  );
}

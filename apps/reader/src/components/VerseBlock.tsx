import type { ReactNode } from 'react';
import type { ContentDocument, Direction, Page } from '../content/schema.js';
import type { DisplayOptions, VerseBlockV2 } from '../content/schema-v2.js';
import {
  blockLayout,
  effectiveJustify,
  effectiveLang,
  effectiveOption,
} from '../direction/effective.js';
import { useI18n } from '../i18n/index.js';
import type { RepeatView } from '../repeat/view.js';
import readingStyles from './ReadingScreen.module.css';
import { InlineText, type RenderNote, useFirstWordSplit, useRichText } from './InlineText.js';
import { RepeatCounter, verseName } from './RepeatCounter.js';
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

/**
 * A verse text or half. In a v3 book (`rich`) it is parsed for inline
 * emphasis (#186, ADR 0037) and the first word is cut on the tree; v1/v2
 * keep the plain-text path byte for byte (E10).
 */
function Text({
  text,
  firstWord,
  rich,
  lang,
  renderNote,
}: {
  text: string;
  firstWord: boolean;
  rich: boolean;
  lang: string | undefined;
  renderNote?: RenderNote | undefined;
}) {
  if (rich) {
    return <RichText text={text} firstWord={firstWord} lang={lang} renderNote={renderNote} />;
  }
  if (!firstWord) return <>{text}</>;
  const [first, rest] = splitFirstWord(text);
  return (
    <>
      <span className={styles.firstWord}>{first}</span>
      {rest}
    </>
  );
}

function RichText({
  text,
  firstWord,
  lang,
  renderNote,
}: {
  text: string;
  firstWord: boolean;
  lang: string | undefined;
  renderNote: RenderNote | undefined;
}) {
  const nodes = useRichText(text);
  const split = useFirstWordSplit(nodes, lang);
  if (!firstWord) return <InlineText nodes={nodes} lang={lang} renderNote={renderNote} />;
  return (
    <>
      <span className={styles.firstWord}>
        <InlineText
          nodes={split.first}
          lang={lang}
          cursiveOf={split.cursiveOf}
          renderNote={renderNote}
        />
      </span>
      <InlineText
        nodes={split.rest}
        lang={lang}
        cursiveOf={split.cursiveOf}
        renderNote={renderNote}
      />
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
  /** The page's index in the file, for the repeat counter (#124). */
  pageIndex?: number | undefined;
  /** The repeat counters; absent: no counter (#124). */
  repeat?: RepeatView | undefined;
  /** A v3 book: verse text and halves carry inline emphasis (#186). */
  rich?: boolean | undefined;
  /** A v3 page with notes: `[^id]` markers become note links (#184). */
  renderNote?: RenderNote | undefined;
}

/**
 * A verse (design 4.1-4.5, ADR 0028): one `<p>` in the verse's direction;
 * the label, each half and the text are their own isolates in that
 * direction. Every value is a React text child (AC13); quote marks come from
 * CSS only, so they are not in the text (AC8).
 */
export function VerseBlock({
  doc: document,
  page,
  block,
  dir,
  lang,
  index,
  pageIndex,
  repeat,
  rich = false,
  renderNote,
}: VerseBlockProps) {
  // A verse only exists in a v2 or v3 document; a v1 one has no display options.
  const doc = document as DisplayOptions;
  const quoted = effectiveOption(doc, page, block, 'quoteMarks');
  // The spread layout (#183, ADR 0036): full justify by default, the halves
  // of a two-part verse spread across the line (row f).
  const spread = blockLayout(document, page, block) === 'spread';
  const justify = effectiveJustify(doc, page, block, spread ? 'spread' : 'standard');
  const hasLabel = block.label !== undefined;
  // Only without a label (AC7).
  const firstWord = !hasLabel && effectiveOption(doc, page, block, 'firstWordEmphasis');
  const spreadParts = spread && block.parts !== undefined;
  // The language an `em` with no letter falls back to (#186 design 4.2).
  const textLang = effectiveLang(document, page, block);

  // Class names come from constants only, never from file text (security C4).
  const className = [
    readingStyles.block,
    styles.verse,
    spread ? readingStyles.spreadText : '',
    justify && !spread ? styles.justify : '',
    // A text verse is one justify target; a parts verse's halves are (below).
    justify && spread && !spreadParts ? readingStyles.spreadJustify : '',
  ]
    .filter(Boolean)
    .join(' ');
  const textTarget = justify && spread && !spreadParts ? { 'data-justify-target': '' } : {};

  const label = hasLabel ? (
    <>
      <bdi className={styles.label} dir={dir}>
        {block.label!.replace(/\s*[\r\n]+\s*/g, ' ')}
      </bdi>{' '}
    </>
  ) : null;

  const verse = spreadParts ? (
    <p className={className} dir={dir} lang={lang} data-block-index={index}>
      <SpreadParts
        parts={block.parts!}
        dir={dir}
        label={label}
        quoted={quoted}
        firstWord={firstWord}
        justify={justify}
        rich={rich}
        lang={textLang}
        renderNote={renderNote}
      />
    </p>
  ) : (
    <p className={className} dir={dir} lang={lang} data-block-index={index} {...textTarget}>
      {label}
      {/* The verse text (A, separator, B): quote marks go around it, not the label. */}
      <span className={quoted ? styles.quoted : undefined}>
        {block.parts !== undefined ? (
          <>
            <bdi dir={dir}>
              <Text
                text={normalise(block.parts[0])}
                firstWord={firstWord}
                rich={rich}
                lang={textLang}
                renderNote={renderNote}
              />
            </bdi>
            <span className={styles.separator}>{VERSE_SEPARATOR}</span>
            <bdi dir={dir}>
              <Text
                text={normalise(block.parts[1])}
                firstWord={false}
                rich={rich}
                lang={textLang}
                renderNote={renderNote}
              />
            </bdi>
          </>
        ) : (
          <Text
            text={normalise(block.text ?? '')}
            firstWord={firstWord}
            rich={rich}
            lang={textLang}
            renderNote={renderNote}
          />
        )}
      </span>
    </p>
  );
  const info =
    block.repeat !== undefined &&
    repeat !== undefined &&
    pageIndex !== undefined &&
    index !== undefined
      ? repeat.countFor(pageIndex, index)
      : null;
  if (info === null) return verse;
  // The counter is a sibling of the verse, never inside it: the verse text and
  // its copy stay as in #123 (design 4.1).
  return (
    <div className={styles.verseRow}>
      {verse}
      <Counter
        info={info}
        label={block.label}
        view={repeat!}
        pageIndex={pageIndex!}
        blockIndex={index!}
      />
    </div>
  );
}

/**
 * A two-part verse in the spread layout (#183 design 4.6): two flex items,
 * [label + A + separator] and [B]. The open quote hugs A, the close quote
 * hugs B; the separator stays glued to the end of A. Each half is its own
 * justify target for the last-line pass.
 */
function SpreadParts({
  parts,
  dir,
  label,
  quoted,
  firstWord,
  justify,
  rich,
  lang,
  renderNote,
}: {
  parts: readonly [string, string];
  dir: Direction;
  label: ReactNode;
  quoted: boolean;
  firstWord: boolean;
  justify: boolean;
  rich: boolean;
  lang: string | undefined;
  renderNote: RenderNote | undefined;
}) {
  const half = justify ? readingStyles.spreadJustify : undefined;
  const target = justify ? { 'data-justify-target': '' } : {};
  return (
    <span className={styles.partsRow}>
      <span className={half} {...target}>
        {label}
        <bdi dir={dir} className={quoted ? styles.quoteOpen : undefined}>
          <Text
            text={normalise(parts[0])}
            firstWord={firstWord}
            rich={rich}
            lang={lang}
            renderNote={renderNote}
          />
        </bdi>
        <span className={styles.separator}>{VERSE_SEPARATOR}</span>
      </span>
      <span className={half} {...target}>
        <bdi dir={dir} className={quoted ? styles.quoteClose : undefined}>
          <Text
            text={normalise(parts[1])}
            firstWord={false}
            rich={rich}
            lang={lang}
            renderNote={renderNote}
          />
        </bdi>
      </span>
    </span>
  );
}

function Counter({
  info,
  label,
  view,
  pageIndex,
  blockIndex,
}: {
  info: { count: number; total: number; verseNumber: number };
  label: string | undefined;
  view: RepeatView;
  pageIndex: number;
  blockIndex: number;
}) {
  const { t, format } = useI18n();
  const { onCount, onReset } = view;
  return (
    <RepeatCounter
      count={info.count}
      total={info.total}
      mode={view.mode}
      pending={view.pending}
      verseName={verseName(label, info.verseNumber, t, format)}
      onCount={
        view.mode === 'interactive' && onCount !== undefined
          ? () => onCount(pageIndex, blockIndex)
          : undefined
      }
      onReset={
        view.mode === 'interactive' && onReset !== undefined
          ? (badge) => onReset(pageIndex, blockIndex, badge)
          : undefined
      }
    />
  );
}

import type { ReactNode } from 'react';
import type { Block, ContentDocument, Page } from '../content/schema.js';
import type { RepeatView } from '../repeat/view.js';
import { blockDir } from '../direction/effective.js';
import { InstructionBlock } from './InstructionBlock.js';
import styles from './ReadingScreen.module.css';
import { VerseBlock } from './VerseBlock.js';

/** `\r\n` and lone `\r` are line breaks like `\n` (AC33, design.md section 7). */
export function normaliseLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export interface ContentBlockProps {
  doc: ContentDocument;
  page: Page;
  block: Block;
  /** The block's index in the page in the file (`data-block-index`, scroll anchoring). */
  index?: number;
  /** The page's index in the file and the repeat counters (#124). */
  pageIndex?: number;
  repeat?: RepeatView | undefined;
}

/**
 * One block: its own element with an explicit effective `dir` (a bidi
 * isolate), its `lang` when known, `text-align: start` and
 * `white-space: pre-line` (AC10, AC11, AC14, AC33). The text is a React
 * child, never HTML (AC4). Verses and instructions (schema v2, #123) have
 * their own components; paragraphs and headings are unchanged.
 */
export function ContentBlock({ doc, page, block, index, pageIndex, repeat }: ContentBlockProps) {
  const dir = blockDir(doc, page, block);
  const lang = block.lang ?? page.lang;
  if (block.type === 'verse') {
    return (
      <VerseBlock
        doc={doc}
        page={page}
        block={block}
        dir={dir}
        lang={lang}
        index={index}
        pageIndex={pageIndex}
        repeat={repeat}
      />
    );
  }
  if (block.type === 'instruction') {
    return <InstructionBlock block={block} dir={dir} lang={lang} index={index} />;
  }
  const text = normaliseLineBreaks(block.text);
  if (block.type === 'heading') {
    return (
      <h2
        className={`${styles.block} ${styles.heading}`}
        dir={dir}
        lang={lang}
        data-block-index={index}
      >
        {text}
      </h2>
    );
  }
  return (
    <p className={styles.block} dir={dir} lang={lang} data-block-index={index}>
      {text}
    </p>
  );
}

const NONE: ReadonlySet<string> = new Set();

/** The page's blocks the reader sees: those without `when`, or whose flag is on (AC14). */
export function visibleBlocks(
  page: Page,
  on: ReadonlySet<string>,
): { block: Block; index: number }[] {
  const shown: { block: Block; index: number }[] = [];
  page.blocks.forEach((block, index) => {
    if (block.when === undefined || on.has(block.when)) shown.push({ block, index });
  });
  return shown;
}

/**
 * The blocks of one page. `lang` is inherited from the article, so only
 * overrides are set. A block whose flag is off is not rendered at all (no
 * gap, no marker, U1); each block keeps its index in the file as its key and
 * `data-block-index` (security C8, C9).
 */
export function PageView({
  doc,
  page,
  on = NONE,
  allHidden = null,
  pageIndex,
  repeat,
}: {
  doc: ContentDocument;
  page: Page;
  on?: ReadonlySet<string>;
  /** Shown instead when every block of the page is hidden (design 6.3). */
  allHidden?: ReactNode;
  /** The page's index in the file, for the repeat counters (#124). */
  pageIndex?: number;
  repeat?: RepeatView | undefined;
}) {
  const shown = visibleBlocks(page, on);
  return (
    <div className={styles.page} lang={page.lang}>
      {shown.length === 0
        ? allHidden
        : shown.map(({ block, index }) => (
            <ContentBlock
              key={index}
              doc={doc}
              page={page}
              block={block}
              index={index}
              {...(pageIndex !== undefined ? { pageIndex } : {})}
              repeat={repeat}
            />
          ))}
    </div>
  );
}

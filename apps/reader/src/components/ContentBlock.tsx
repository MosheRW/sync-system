import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { forEachPageBlock } from '../content/blocks.js';
import { parseInline } from '../content/inline.js';
import {
  type PageNoteTable,
  buildPageNoteTable,
  pageNoteIds,
  richTextsOf,
} from '../content/notes.js';
import type { Block, ContentDocument, Page } from '../content/schema.js';
import type { RepeatView } from '../repeat/view.js';
import {
  blockDir,
  blockLayout,
  effectiveJustify,
  effectiveLang,
  pageDir,
  pageLayout,
} from '../direction/effective.js';
import type { DisplayOptions } from '../content/schema-v2.js';
import { useMediaQuery } from '../group/use-media-query.js';
import type { NotesView } from '../notes/view.js';
import { InlineText, type RenderNote, useRichText } from './InlineText.js';
import { InstructionBlock } from './InstructionBlock.js';
import { NoteMarker } from './NoteMarker.js';
import { NotesSection, noteBaseId, noteTitleId } from './NotesSection.js';
import styles from './ReadingScreen.module.css';
import { RepeatSection } from './RepeatSection.js';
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
  /** A v3 page with notes: draws `[^id]` markers as note links (#184). */
  renderNote?: RenderNote | undefined;
}

/**
 * One block: its own element with an explicit effective `dir` (a bidi
 * isolate), its `lang` when known, `text-align: start` and
 * `white-space: pre-line` (AC10, AC11, AC14, AC33). The text is a React
 * child, never HTML (AC4). Verses and instructions (schema v2, #123) have
 * their own components; paragraphs and headings are unchanged.
 */
export function ContentBlock({
  doc,
  page,
  block,
  index,
  pageIndex,
  repeat,
  renderNote,
}: ContentBlockProps) {
  // A counted section (#190): its own component, which renders its children
  // through this one in child mode (security S9).
  if (block.type === 'section') {
    return (
      <RepeatSection
        doc={doc}
        page={page}
        section={block}
        index={index}
        pageIndex={pageIndex}
        repeat={repeat}
        renderNote={renderNote}
      />
    );
  }
  const dir = blockDir(doc, page, block);
  const lang = block.lang ?? page.lang;
  // Schema v3 rich text (#186, ADR 0037): read once here. v1/v2 strings are
  // never parsed (E10).
  const rich = doc.schemaVersion >= 3;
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
        rich={rich}
        renderNote={renderNote}
      />
    );
  }
  if (block.type === 'instruction') {
    return <InstructionBlock block={block} dir={dir} lang={lang} index={index} />;
  }
  const text = normaliseLineBreaks(block.text);
  // The spread layout (#183, ADR 0036): constant class names only (C4).
  const spread = blockLayout(doc, page, block) === 'spread';
  if (block.type === 'heading') {
    // Headings are never justified; only their size follows the layout.
    const className = [styles.block, styles.heading, spread ? styles.spreadHeading : '']
      .filter(Boolean)
      .join(' ');
    return (
      <h2 className={className} dir={dir} lang={lang} data-block-index={index}>
        {text}
      </h2>
    );
  }
  // A spread paragraph is justified unless the page or document says
  // `justify: false` (paragraphs have no `justify` of their own).
  const justify = spread && effectiveJustify(doc as DisplayOptions, page, undefined, 'spread');
  const className = [
    styles.block,
    spread ? styles.spreadText : '',
    justify ? styles.spreadJustify : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <p
      className={className}
      dir={dir}
      lang={lang}
      data-block-index={index}
      {...(justify ? { 'data-justify-target': '' } : {})}
    >
      {rich ? (
        <RichParagraph text={text} lang={effectiveLang(doc, page, block)} renderNote={renderNote} />
      ) : (
        text
      )}
    </p>
  );
}

/** A v3 paragraph's text with inline emphasis, parsed once per string (E6). */
function RichParagraph({
  text,
  lang,
  renderNote,
}: {
  text: string;
  lang: string | undefined;
  renderNote: RenderNote | undefined;
}) {
  return <InlineText nodes={useRichText(text)} lang={lang} renderNote={renderNote} />;
}

const NONE: ReadonlySet<string> = new Set();

/** Whether the reader sees a block: it has no `when`, or its flag is on (AC14). */
export function blockShown(block: Block, on: ReadonlySet<string>): boolean {
  return block.when === undefined || on.has(block.when);
}

/** The page's blocks the reader sees: those without `when`, or whose flag is on (AC14). */
export function visibleBlocks(
  page: Page,
  on: ReadonlySet<string>,
): { block: Block; index: number }[] {
  const shown: { block: Block; index: number }[] = [];
  page.blocks.forEach((block, index) => {
    if (blockShown(block, on)) shown.push({ block, index });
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
  notes,
}: {
  doc: ContentDocument;
  page: Page;
  on?: ReadonlySet<string>;
  /** Shown instead when every block of the page is hidden (design 6.3). */
  allHidden?: ReactNode;
  /** The page's index in the file, for the repeat counters (#124). */
  pageIndex?: number;
  repeat?: RepeatView | undefined;
  /** The notes' open state (#184); absent: no notes section, markers literal. */
  notes?: NotesView | undefined;
}) {
  const shown = visibleBlocks(page, on);
  // Row d (#183): the block gap of a spread page.
  const className =
    pageLayout(doc, page) === 'spread' ? `${styles.page} ${styles.pageSpread}` : styles.page;
  const pageRef = useRef<HTMLDivElement>(null);
  const linked = usePageNotes(doc, page, on, pageIndex ?? 0, notes, pageRef);
  return (
    <div ref={pageRef} className={className} lang={page.lang}>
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
              renderNote={linked?.renderNote}
            />
          ))}
      {linked !== null ? <div className={styles.notes}>{linked.section}</div> : null}
    </div>
  );
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Scrolls an element into view (instant with reduced motion) and focuses it. */
function bringIntoView(el: HTMLElement, block: ScrollLogicalPosition, behavior: ScrollBehavior) {
  // Not in every environment (jsdom has none).
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block, behavior });
  el.focus({ preventScroll: true });
}

/**
 * The page's notes (#184 architecture 4.2, 4.3): the note table (memoised
 * per page object, O(text)), the marker renderer, the section, and the
 * scroll and focus moves. Those run only from this reader's own activation
 * (a marker, "Show", back), never from a leader change (security N8).
 */
function usePageNotes(
  doc: ContentDocument,
  page: Page,
  on: ReadonlySet<string>,
  pageIndex: number,
  notes: NotesView | undefined,
  pageRef: RefObject<HTMLDivElement | null>,
): { renderNote: RenderNote; section: ReactNode } | null {
  const table = useMemo(
    (): PageNoteTable | null => (doc.schemaVersion >= 3 ? buildPageNoteTable(page) : null),
    [doc.schemaVersion, page],
  );
  const baseId = noteBaseId(useId());
  const reduced = useMediaQuery(REDUCED_MOTION);
  const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth';
  // The marker last used to open each note, for "back" (design F8).
  const lastFrom = useRef(new Map<number, HTMLElement>());
  const [focusRequest, setFocusRequest] = useState<{ index: number; id: number } | null>(null);

  // Notes with a marker in a visible block: those get a back link.
  const visibleRefs = useMemo(() => {
    const found = new Set<number>();
    if (table === null) return found;
    // A visible section's children too (#190); a hidden one is not walked.
    const shown = { blocks: visibleBlocks(page, on).map(({ block }) => block) };
    forEachPageBlock(shown, (block) => {
      for (const text of richTextsOf(block)) {
        for (const id of pageNoteIds(parseInline(text).nodes)) {
          const index = table.indexOf(id);
          if (index !== undefined) found.add(index);
        }
      }
    });
    return found;
  }, [table, page, on]);

  const reveal = useCallback(
    (index: number, from: HTMLElement | null) => {
      if (from !== null) lastFrom.current.set(index, from);
      notes?.open(pageIndex, index);
      setFocusRequest((prev) => ({ index, id: (prev?.id ?? 0) + 1 }));
    },
    [notes, pageIndex],
  );

  // After the note is open (committed), bring its title under the header.
  useEffect(() => {
    if (focusRequest === null) return;
    const title = document.getElementById(noteTitleId(baseId, focusRequest.index));
    if (title === null) return;
    bringIntoView(title, 'start', behavior);
    // Only per request: the scroll behaviour is read at that moment.
  }, [focusRequest]);

  const back = useCallback(
    (index: number) => {
      let marker: HTMLElement | null | undefined = lastFrom.current.get(index);
      if (marker === undefined || !marker.isConnected) {
        // The first marker of the note in a visible block (an integer selector).
        marker = pageRef.current?.querySelector<HTMLElement>(
          `[data-note-ref="${String(Math.trunc(index))}"]`,
        );
      }
      if (marker === null || marker === undefined) return;
      bringIntoView(marker, 'center', behavior);
    },
    [behavior, pageRef],
  );

  // "Show" on the banner: the marker path without a marker (scroll + focus).
  const revealRequest = notes?.reveal ?? null;
  const handledReveal = useRef(revealRequest?.id ?? 0);
  useEffect(() => {
    if (revealRequest === null || revealRequest.id === handledReveal.current) return;
    handledReveal.current = revealRequest.id;
    if (revealRequest.pageIndex === pageIndex) reveal(revealRequest.noteIndex, null);
  }, [revealRequest, pageIndex, reveal]);

  if (table === null || notes === undefined) return null;
  const renderNote: RenderNote = (node, key) => {
    const index = table.indexOf(node.id);
    // An unknown ID (only in an unvalidated book): literal, never a link (N6).
    if (index === undefined) return node.source;
    const note = table.byIndex[index]!;
    return (
      <NoteMarker
        key={key}
        targetId={noteTitleId(baseId, index)}
        index={index}
        number={note.number}
        title={note.title}
        onActivate={(at, marker) => reveal(at, marker)}
      />
    );
  };
  const section = (
    <NotesSection
      table={table}
      pageIndex={pageIndex}
      view={notes}
      baseId={baseId}
      dir={pageDir(doc, page)}
      lang={effectiveLang(doc, page)}
      hasBack={(index) => visibleRefs.has(index)}
      onBack={back}
    />
  );
  return { renderNote, section };
}

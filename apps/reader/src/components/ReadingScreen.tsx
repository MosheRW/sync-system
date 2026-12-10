import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { LoadedContent } from '../content/loader.js';
import type { Block, ContentDocument, Page } from '../content/schema.js';
import type { ChildBlockV3, TextBlockV3 } from '../content/schema-v3.js';
import { forEachPageBlock } from '../content/blocks.js';
import { buildRepeatTable } from '../content/repeat.js';
import {
  blockDir,
  documentDir,
  documentLayout,
  effectiveLang,
  usesSpread,
} from '../direction/effective.js';
import { type FlagStore, createFlagStore } from '../flags/flag-store.js';
import { type Flags, useFlags } from '../flags/use-flags.js';
import { useI18n } from '../i18n/index.js';
import { useLastLineFit } from '../layout/use-last-line-fit.js';
import { type MoveSource, usePageNavigation } from '../navigation/use-page-navigation.js';
import { useScrollAnchor } from '../navigation/use-scroll-anchor.js';
import { useSoloNotes } from '../notes/use-solo-notes.js';
import type { NotesView } from '../notes/view.js';
import { countedName } from '../repeat/name.js';
import { useRepeatCounts } from '../repeat/use-repeat-counts.js';
import { type RepeatView, countInfo, itemAt } from '../repeat/view.js';
import { AllHiddenNotice, pageFlags } from './AllHiddenNotice.js';
import { bannerText } from './banner-text.js';
import { PageView, visibleBlocks } from './ContentBlock.js';
import { LiveAnnouncer } from './LiveAnnouncer.js';
import { PageNav } from './PageNav.js';
import { type BannerSection, ReaderHeader } from './ReaderHeader.js';
import styles from './ReadingScreen.module.css';
import { SectionsButton } from './SectionsButton.js';
import { ThemeToggle } from './ThemeToggle.js';
import { WhatToShowSheet } from './WhatToShowSheet.js';

export interface ReadingScreenProps {
  content: LoadedContent;
  /** Move focus to the article on mount (after a successful retry). */
  focusContent?: boolean;
  /** The first page shown, e.g. restored from this tab's storage (#24 AC36). */
  initialIndex?: number;
  /** Every page change, with who caused it (the reader or the app). */
  onPageChange?: (index: number, source: MoveSource) => void;
  /** The Group button (#24 design 5.1). */
  headerEndSlot?: ReactNode;
  /** Docked prompts and the approval tray, after the article (design 4.1, 6.13-6.15). */
  overlay?: ReactNode;
  /** Inside the sticky header, under its row: the leader's code strip (design 4.2). */
  belowHeader?: ReactNode;
  /**
   * The banner slot (#25 design 2.1, D1): one banner, sticky at the top of
   * the reading column under the header, before `notices`.
   */
  banner?: ReactNode;
  /** At the top of the reading region: the leader's codes notices (design 6.6). */
  notices?: ReactNode;
  /** The leader's Group panel column at 1024 px and up (design 4.3). */
  aside?: ReactNode;
  /** Replaces the article; header and page navigation are hidden (mismatch block, 6.11). */
  blocked?: ReactNode;
  /** A group announcement for the shared live region (design 9); a page announcement wins. */
  announce?: { readonly text: string; readonly id: number } | null;
  /** The assertive channel (#25 D4): keep-alive appearance and run-out only. */
  announceAssertive?: { readonly text: string; readonly id: number } | null;
  /** The app moves the page (a group move): `goTo(index, 'app')` once per `id`. */
  jumpRequest?: { readonly index: number; readonly id: number } | null;
  /**
   * Where the reader's flag choices are kept (ADR 0027). Absent or `null`:
   * in memory only, and the sheet says they can't be saved.
   */
  flagStore?: FlagStore | null;
  /** In a group: the sheet says the choice isn't shared (#123 design F4). */
  inGroup?: boolean;
  /**
   * The flags turned on, on mount and after each change (#123): the group
   * code uses them to never announce a count this device hides (#190 S10).
   */
  onFlagsChange?: (on: ReadonlySet<string>) => void;
  /**
   * The repeat counters from the group code (#124). Absent: the reader's own
   * counts, in memory only (solo, D3). Own taps are announced here either way.
   */
  repeat?: RepeatView;
  /**
   * The notes' open state from the group code (#184). Absent: the reader's
   * own, in memory only, reset on every page change.
   */
  notes?: NotesView;
  /** A row in the page navigation bar, above the buttons (#185 design 3). */
  navExtra?: ReactNode;
}

/**
 * Banner line 2 (#183 design 5.1): the text of the first visible heading
 * block of the page, line breaks collapsed, in its own direction and
 * language; `null` when the page shows none (no carry-forward). A heading
 * inside a visible counted section counts; a hidden section's don't (#190,
 * security S10).
 */
function bannerSection(
  doc: ContentDocument,
  page: Page,
  shown: readonly { block: Block }[],
): BannerSection | null {
  let heading: TextBlockV3 | undefined;
  forEachPageBlock<Block, ChildBlockV3>({ blocks: shown.map(({ block }) => block) }, (block) => {
    if (heading === undefined && block.type === 'heading') heading = block;
  });
  if (heading === undefined) return null;
  const text = bannerText(heading.text ?? '');
  return { text, dir: blockDir(doc, page, heading), lang: effectiveLang(doc, page, heading) };
}

/** No storage: choices last until the page closes. */
const MEMORY_FLAGS = createFlagStore(null);

/** The article's ID, so group prompts can return focus to it (design 9). */
export const ARTICLE_ID = 'reader-article';

/**
 * One book, as if it were the only one (AC24): header, the content article
 * in the document's own direction and language, mirrored page navigation
 * and a live region. There is no link of any kind on this screen (AC36).
 */
export function ReadingScreen({
  content,
  focusContent = false,
  initialIndex = 0,
  onPageChange,
  headerEndSlot,
  overlay,
  belowHeader,
  banner,
  notices,
  aside,
  blocked,
  announce = null,
  announceAssertive = null,
  jumpRequest = null,
  flagStore = null,
  inGroup = false,
  onFlagsChange,
  repeat,
  notes,
  navExtra = null,
}: ReadingScreenProps) {
  const { t, format } = useI18n();
  const { document: doc } = content;
  const docDir = documentDir(doc);
  // The document's layout sets the column and the header (#183 rows e, g).
  const spreadDoc = documentLayout(doc) === 'spread';
  const total = doc.pages.length;
  const articleRef = useRef<HTMLElement>(null);
  // Swipes count anywhere between the header and the nav bar, not only
  // over the text: short pages leave most of <main> empty (design.md 5).
  const contentRegionRef = useRef<HTMLElement>(null);
  const nav = usePageNavigation(total, docDir, contentRegionRef, {
    initialIndex,
    ...(onPageChange ? { onMove: onPageChange } : {}),
    swipeKey: blocked !== undefined && blocked !== null,
  });
  const [announcement, setAnnouncement] = useState('');
  const [assertive, setAssertive] = useState('');
  const page = doc.pages[nav.index] ?? doc.pages[0]!;
  // Page notes (#184): the group's view, or the reader's own.
  const soloNotes = useSoloNotes(nav.index);
  const notesView = notes ?? soloNotes;
  // The reader's own flags (#123): never sent, never in the page index (AC16, AC19).
  const stored = useFlags(doc, flagStore ?? MEMORY_FLAGS);
  useEffect(() => {
    onFlagsChange?.(stored.on);
  }, [onFlagsChange, stored.on]);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Keep the top block the reader sees in place when blocks appear or go (D5).
  const anchor = useScrollAnchor(
    articleRef,
    () => screenRef.current?.querySelector('header')?.getBoundingClientRect().bottom ?? 0,
    stored.on,
  );
  const flags: Flags = {
    ...stored,
    toggle: (id) => {
      anchor.capture();
      stored.toggle(id);
    },
    set: (id, on) => {
      anchor.capture();
      stored.set(id, on);
    },
    hideAll: () => {
      anchor.capture();
      stored.hideAll();
    },
  };
  // Repeat counters (#124): the group's view, or the reader's own counts.
  const table = useMemo(() => buildRepeatTable(doc), [doc]);
  const solo = useRepeatCounts(table);
  const { counts: soloCounts, count: soloCount, reset: soloReset } = solo;
  const repeatView = useMemo((): RepeatView => {
    const named = (pageIndex: number, blockIndex: number, template: string): string | null => {
      const k = table.ordinalOf(pageIndex, blockIndex);
      const info = view.countFor(pageIndex, blockIndex);
      if (k === undefined || info === null) return null;
      const verse = countedName(info.item, t, format);
      return format(template, { verse, count: info.count, total: info.total });
    };
    const view: RepeatView = repeat ?? {
      countFor: (pageIndex, blockIndex) => countInfo(table, soloCounts, pageIndex, blockIndex),
      itemAt: (pageIndex, blockIndex) => itemAt(table, pageIndex, blockIndex),
      mode: 'interactive',
      pending: false,
      onCount: (pageIndex, blockIndex) => {
        const k = table.ordinalOf(pageIndex, blockIndex);
        if (k !== undefined) soloCount(k);
      },
      // Solo: at once, no confirmation (D1); Reset goes, focus to the badge.
      onReset: (pageIndex, blockIndex, badge) => {
        const k = table.ordinalOf(pageIndex, blockIndex);
        if (k === undefined) return;
        const text = named(pageIndex, blockIndex, t.repeatAnnounceReset);
        soloReset(k);
        badge?.focus();
        if (text !== null) setAnnouncement(text);
      },
    };
    if (view.mode !== 'interactive' || view.onCount === undefined) return view;
    const onCount = view.onCount;
    return {
      ...view,
      // Own taps are announced at once (design 8.2); at N nothing happens.
      onCount: (pageIndex, blockIndex) => {
        const info = view.countFor(pageIndex, blockIndex);
        if (info === null || info.count >= info.total) return;
        onCount(pageIndex, blockIndex);
        const next = info.count + 1;
        const verse = countedName(info.item, t, format);
        setAnnouncement(
          format(next >= info.total ? t.repeatAnnounceDone : t.repeatAnnounceCount, {
            verse,
            count: next,
            total: info.total,
          }),
        );
      },
    };
  }, [repeat, table, soloCounts, soloCount, soloReset, t, format]);
  // The short-last-line rule (#183 row a): only books with a spread level.
  const spreadAnywhere = useMemo(() => usesSpread(doc), [doc]);
  useLastLineFit(
    articleRef,
    spreadAnywhere,
    `${nav.index}-${nav.endNudge?.count ?? 0}-${[...flags.on].join(',')}`,
  );
  const shown = visibleBlocks(page, flags.on);
  const allHidden = shown.length === 0;
  // Banner line 2 (#183 design 5.1): the page's first visible heading, kept
  // across re-renders (count taps, announcements) of the same page.
  const section = useMemo(
    () => (spreadDoc ? bannerSection(doc, page, visibleBlocks(page, flags.on)) : null),
    [spreadDoc, doc, page, flags.on],
  );
  const allHiddenRef = useRef(allHidden);
  allHiddenRef.current = allHidden;
  const screenRef = useRef<HTMLDivElement>(null);

  // The banner sticks under the sticky header, whose height changes with the
  // code strip: the height goes to a custom property through the CSSOM (no
  // `style=` attribute, #24 R12).
  const hasBanner = banner !== undefined && banner !== null;
  useEffect(() => {
    const screen = screenRef.current;
    const header = screen?.querySelector('header');
    if (!hasBanner || !screen || !header || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      screen.style.setProperty('--header-block-size', `${header.getBoundingClientRect().height}px`);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [hasBanner]);

  useEffect(() => {
    document.title = doc.title?.replace(/\s*[\r\n]+\s*/g, ' ') ?? t.readingFallbackName;
  }, [doc.title, t.readingFallbackName]);

  useEffect(() => {
    if (focusContent) articleRef.current?.focus();
  }, [focusContent]);

  const pageAnnouncedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (nav.lastMove !== null) {
      pageAnnouncedAt.current = Date.now();
      // A page with every block hidden says so (#123 design 8.2).
      const template = allHiddenRef.current ? t.pageAnnouncementAllHidden : t.pageAnnouncement;
      setAnnouncement(format(template, { n: nav.index + 1, total }));
    }
  }, [nav.index, nav.lastMove, total, format, t.pageAnnouncement, t.pageAnnouncementAllHidden]);

  // One polite region for pages and group messages; a group message that
  // arrives with a page turn doesn't replace "Page n of N" (design 9).
  useEffect(() => {
    if (announce === null) return;
    if (Date.now() - pageAnnouncedAt.current < 100) return;
    setAnnouncement(announce.text);
  }, [announce]);

  useEffect(() => {
    if (announceAssertive !== null) setAssertive(announceAssertive.text);
  }, [announceAssertive]);

  const bannerSlot = hasBanner ? <div className={styles.banner}>{banner}</div> : null;

  const { goTo } = nav;
  useEffect(() => {
    if (jumpRequest !== null) goTo(jumpRequest.index, 'app');
  }, [jumpRequest, goTo]);

  // Slide in from the side the reader moved toward (design.md section 5):
  // "next" enters from the document's end side.
  const enterFrom =
    nav.lastMove === 'next'
      ? docDir === 'rtl'
        ? styles.fromLeft
        : styles.fromRight
      : nav.lastMove === 'previous'
        ? docDir === 'rtl'
          ? styles.fromRight
          : styles.fromLeft
        : '';
  const nudge =
    nav.endNudge === null
      ? ''
      : (nav.endNudge.side === 'end') === (docDir === 'ltr')
        ? styles.nudgeLeft
        : styles.nudgeRight;

  if (blocked !== undefined && blocked !== null) {
    // Nothing to navigate while blocked: no header, no page navigation (6.11).
    return (
      <div ref={screenRef} className={styles.screen}>
        <main ref={contentRegionRef} className={styles.main}>
          {bannerSlot}
          {notices}
          {blocked}
        </main>
        <LiveAnnouncer message={announcement} assertive={assertive} />
      </div>
    );
  }

  const column = (
    <>
      <main ref={contentRegionRef} className={styles.main}>
        {bannerSlot}
        {notices}
        <article
          ref={articleRef}
          id={ARTICLE_ID}
          tabIndex={-1}
          className={spreadDoc ? `${styles.article} ${styles.articleSpread}` : styles.article}
          dir={docDir}
          lang={doc.lang}
          aria-label={doc.title?.replace(/\s*[\r\n]+\s*/g, ' ') ?? t.readingFallbackName}
        >
          <div
            key={`${nav.index}-${nav.endNudge?.count ?? 0}`}
            className={`${styles.pageFrame} ${enterFrom} ${nudge}`}
          >
            <PageView
              doc={doc}
              page={page}
              pageIndex={nav.index}
              repeat={repeatView}
              notes={notesView}
              on={flags.on}
              allHidden={
                <AllHiddenNotice
                  flags={pageFlags(page, flags.declared)}
                  docDir={docDir}
                  docLang={doc.lang}
                  inGroup={inGroup}
                  onShow={(id) => {
                    flags.set(id, true);
                    // The notice goes; a screen reader starts at the first block.
                    articleRef.current?.focus();
                  }}
                  onChoose={() => setSheetOpen(true)}
                />
              }
            />
          </div>
        </article>
        <div className={styles.overlay}>{overlay}</div>
      </main>
      <PageNav
        docDir={docDir}
        index={nav.index}
        total={total}
        onAction={nav.perform}
        extra={navExtra}
      />
    </>
  );

  return (
    <div ref={screenRef} className={styles.screen}>
      <ReaderHeader
        title={doc.title}
        docDir={docDir}
        docLang={doc.lang}
        index={nav.index}
        total={total}
        sectionsSlot={
          flags.declared.length > 0 ? (
            <SectionsButton
              count={flags.on.size}
              expanded={sheetOpen}
              onOpen={() => setSheetOpen(true)}
            />
          ) : null
        }
        endSlot={headerEndSlot}
        below={belowHeader}
        themeSlot={<ThemeToggle onAnnounce={setAnnouncement} />}
        variant={spreadDoc ? 'banner' : 'standard'}
        section={section}
      />
      {aside !== undefined && aside !== null ? (
        <div className={styles.withPanel}>
          <div className={styles.column}>{column}</div>
          {aside}
        </div>
      ) : (
        column
      )}
      {sheetOpen ? (
        <WhatToShowSheet
          flags={flags}
          docDir={docDir}
          docLang={doc.lang}
          inGroup={inGroup}
          onClose={() => setSheetOpen(false)}
          // From the notice: back to the article when the notice is gone.
          returnFocus={() => articleRef.current}
        />
      ) : null}
      <LiveAnnouncer message={announcement} assertive={assertive} />
    </div>
  );
}

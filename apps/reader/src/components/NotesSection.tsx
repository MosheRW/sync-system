import type { PageNote, PageNoteTable } from '../content/notes.js';
import type { Direction } from '../content/schema.js';
import { useI18n } from '../i18n/index.js';
import type { NotesView } from '../notes/view.js';
import { InlineText, useRichText } from './InlineText.js';
import styles from './Notes.module.css';
import { PlainText } from './PlainText.js';

/**
 * DOM ids of a note (#184 architecture D2, security N5, L2): a constant
 * prefix, the page view's `useId()` reduced to `[A-Za-z0-9_-]`, and the
 * note's integer index. Never file text; never starts with the join-link
 * fragment `t=`.
 */
export function noteBaseId(reactId: string): string {
  return `note-${reactId.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

export const noteTitleId = (base: string, index: number) => `${base}-${index}`;
const noteRegionId = (base: string, index: number) => `${base}-${index}-text`;
const noteTagId = (base: string, index: number) => `${base}-${index}-tag`;

export interface NotesSectionProps {
  table: PageNoteTable;
  pageIndex: number;
  view: NotesView;
  baseId: string;
  /** The page's direction and language: titles and texts are content. */
  dir: Direction;
  lang: string | undefined;
  /** The note has a marker in a visible block: show its back link. */
  hasBack: (index: number) => boolean;
  onBack: (index: number) => void;
}

/**
 * The page's notes (#184 architecture 4.3, design 4.2-4.4): a section after
 * the blocks, one disclosure per note in number order. Every string is a
 * React text child; ids and `data-note-index` are integers (N5, N7).
 */
export function NotesSection({
  table,
  pageIndex,
  view,
  baseId,
  dir,
  lang,
  hasBack,
  onBack,
}: NotesSectionProps) {
  const i18n = useI18n();
  const headingId = `${baseId}-heading`;
  const ui = { lang: i18n.lang, dir: i18n.dir };
  return (
    <section className={styles.section} aria-labelledby={headingId} dir={dir} lang={lang}>
      <h2 id={headingId} className={styles.heading} {...ui}>
        {i18n.t.notesHeading}
      </h2>
      {view.role === 'leader' && !view.previewing ? (
        <p className={styles.caption} {...ui}>
          {i18n.t.notesLeaderCaption}
        </p>
      ) : null}
      {table.notes.map((note) => (
        <NoteItem
          key={note.index}
          note={note}
          pageIndex={pageIndex}
          view={view}
          baseId={baseId}
          dir={dir}
          lang={lang}
          back={hasBack(note.index)}
          onBack={onBack}
        />
      ))}
    </section>
  );
}

function NoteItem({
  note,
  pageIndex,
  view,
  baseId,
  dir,
  lang,
  back,
  onBack,
}: {
  note: PageNote;
  pageIndex: number;
  view: NotesView;
  baseId: string;
  dir: Direction;
  lang: string | undefined;
  back: boolean;
  onBack: (index: number) => void;
}) {
  const i18n = useI18n();
  const { index } = note;
  const open = view.isOpen(pageIndex, index);
  const local = view.isLocal(pageIndex, index);
  const glow = view.glowing(pageIndex, index);
  const titleId = noteTitleId(baseId, index);
  const regionId = noteRegionId(baseId, index);
  const tagId = noteTagId(baseId, index);
  const ui = { lang: i18n.lang, dir: i18n.dir };
  // Constant class names only (security C4).
  const className = [styles.item, open ? styles.itemOpen : '', glow ? styles.glow : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={className} data-note-index={index}>
      <h3 className={styles.itemHeading}>
        <button
          type="button"
          id={titleId}
          className={styles.title}
          aria-expanded={open}
          aria-controls={regionId}
          // Space and Enter toggle here, never turn the page (like the repeat counter).
          data-own-keys=""
          {...(local ? { 'aria-describedby': tagId } : {})}
          onClick={() => view.toggle(pageIndex, index)}
        >
          <bdi dir="ltr" className={styles.number}>
            {note.number}
          </bdi>{' '}
          <span className={styles.titleText}>
            <PlainText text={note.title} dir={dir} {...(lang ? { lang } : {})} singleLine />
          </span>
          {local ? (
            // Read once, as the button's description (design 4.3).
            <span id={tagId} className={styles.tag} aria-hidden="true" {...ui}>
              {i18n.t.notesLocalTag}
            </span>
          ) : null}
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            className={open ? `${styles.chevron} ${styles.chevronOpen}` : styles.chevron}
          >
            <path
              d="M6 9l6 6 6-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </h3>
      <div
        role="region"
        id={regionId}
        aria-labelledby={titleId}
        hidden={!open}
        className={styles.region}
      >
        <NoteText text={note.text} dir={dir} lang={lang} />
        {back ? (
          <button
            type="button"
            className={styles.back}
            onClick={() => onBack(index)}
            data-own-keys=""
            {...ui}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
              className={styles.backIcon}
            >
              <path
                d="M19 12H5m6-6-6 6 6 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {i18n.t.notesBack}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Note text: emphasis only; a marker inside stays literal (no `renderNote`, N6). */
function NoteText({ text, dir, lang }: { text: string; dir: Direction; lang: string | undefined }) {
  const nodes = useRichText(text);
  return (
    <p className={styles.text} dir={dir} lang={lang}>
      <InlineText nodes={nodes} lang={lang} />
    </p>
  );
}

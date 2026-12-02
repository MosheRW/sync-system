import { Fragment, type ReactNode, useId } from 'react';
import type { Direction, Page } from '../content/schema.js';
import type { Flag } from '../content/schema-v2.js';
import { useI18n } from '../i18n/index.js';
import styles from './Flags.module.css';
import { PlainText } from './PlainText.js';

/** The declared flags this page's blocks use, in the file's order (design 6.3). */
export function pageFlags(page: Page, declared: readonly Flag[]): Flag[] {
  const used = new Set<string>();
  for (const block of page.blocks) if (block.when !== undefined) used.add(block.when);
  return declared.filter((flag) => used.has(flag.id));
}

/** Line breaks collapsed to spaces, as `PlainText` `singleLine` shows them. */
function singleLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ');
}

/** Fills the one `{name}` placeholder of `text` with a React node (labels stay isolated). */
function fill(text: string, name: string, node: ReactNode): ReactNode {
  const parts = text.split(`{${name}}`);
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? node : null}
      {part}
    </Fragment>
  ));
}

export interface AllHiddenNoticeProps {
  /** The flags that would show this page (at least one). */
  flags: readonly Flag[];
  docDir: Direction;
  docLang: string | undefined;
  inGroup: boolean;
  /** One flag: turn it on. */
  onShow: (id: string) => void;
  /** Several flags: open the What to show sheet. */
  onChoose: () => void;
}

/**
 * In place of a page's blocks when every one is hidden (#123 design 6.3,
 * AC17): the StatusScreen recipe at a compact size, in the interface
 * language. Flag labels are content text, isolated with the document's
 * `dir`/`lang`. It never takes focus by itself; the page announcement says it.
 */
export function AllHiddenNotice({
  flags,
  docDir,
  docLang,
  inGroup,
  onShow,
  onChoose,
}: AllHiddenNoticeProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const label = (flag: Flag) => (
    <PlainText text={flag.label} dir={docDir} {...(docLang ? { lang: docLang } : {})} singleLine />
  );
  const labels = flags.map((flag, index) => (
    <Fragment key={index}>
      {index > 0 ? ', ' : null}
      {label(flag)}
    </Fragment>
  ));
  const [only] = flags;
  const headingId = useId();
  return (
    <section className={styles.notice} lang={i18n.lang} dir={i18n.dir} aria-labelledby={headingId}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={styles.noticeIcon}>
        <path
          d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a12.6 12.6 0 0 1-3.2 4.3M6.4 6.4C4.3 7.8 2.7 10 2 12c1 2.5 5 7 10 7a9.6 9.6 0 0 0 4.5-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <h2 id={headingId} className={styles.noticeHeading}>
        {t.allHiddenHeading}
      </h2>
      <p className={styles.noticeBody}>{fill(t.allHiddenBody, 'labels', labels)}</p>
      {inGroup ? <p className={styles.noticeBody}>{t.allHiddenGroup}</p> : null}
      {flags.length === 1 && only !== undefined ? (
        <button
          type="button"
          className={styles.noticeAction}
          // One plain name: browsers pad the isolated label with spaces otherwise.
          aria-label={i18n.format(t.allHiddenShowOne, { label: singleLine(only.label) })}
          onClick={() => onShow(only.id)}
        >
          {fill(t.allHiddenShowOne, 'label', label(only))}
        </button>
      ) : (
        <button type="button" className={styles.noticeAction} onClick={onChoose}>
          {t.allHiddenChoose}
        </button>
      )}
    </section>
  );
}

import type { ReactNode } from 'react';
import type { Direction } from '../content/schema.js';
import { useI18n } from '../i18n/index.js';
import { PlainText } from './PlainText.js';
import styles from './ReadingScreen.module.css';

export interface ReaderHeaderProps {
  title: string | undefined;
  docDir: Direction;
  docLang: string | undefined;
  index: number;
  total: number;
  /** The theme control (#183 design 5.2), on every book, before the Sections button. */
  themeSlot?: ReactNode;
  /** The Sections button (#123 design 5.1), before the Group button; only for books with flags. */
  sectionsSlot?: ReactNode;
  /** The Group button (#24); empty without sync. */
  endSlot?: ReactNode;
  /** A second row inside the sticky header: the leader's code strip (#24 design 4.2). */
  below?: ReactNode;
  /**
   * `banner`: the spread layout's header (#183 design 5.1): counter at the
   * start, the book title over the section centred, the controls at the end.
   */
  variant?: 'standard' | 'banner';
  /** Banner line 2: the first visible heading of the page; `null` leaves it out. */
  section?: BannerSection | null;
}

/** The text of banner line 2 with its own direction and language. */
export interface BannerSection {
  text: string;
  dir: Direction;
  lang?: string | undefined;
}

/**
 * Document title (content, isolated with the document's `dir`/`lang`, line
 * breaks collapsed) and the page counter (interface). No library link or
 * book switcher (AC24, AC36).
 */
export function ReaderHeader({
  title,
  docDir,
  docLang,
  index,
  total,
  themeSlot,
  sectionsSlot,
  endSlot,
  below,
  variant = 'standard',
  section = null,
}: ReaderHeaderProps) {
  const { t, format } = useI18n();
  // pageCounter is numbers and separators only: it is shown in an LTR isolate so
  // "1 / 3" reads in order in an RTL interface. Keep words out of it.
  const counter = (
    <p className={styles.counter}>
      <bdi dir="ltr">{format(t.pageCounter, { n: index + 1, total })}</bdi>
    </p>
  );
  if (variant === 'banner') {
    // Not a live region: the page announcement already says the page changed.
    // DOM order: counter, banner, controls (design 5.2 order).
    return (
      <header className={styles.header}>
        <div className={`${styles.headerInner} ${styles.headerBanner}`}>
          {counter}
          <div className={styles.bannerText}>
            {title !== undefined ? (
              <p className={styles.bannerTitle}>
                <PlainText
                  text={title}
                  dir={docDir}
                  {...(docLang ? { lang: docLang } : {})}
                  singleLine
                />
              </p>
            ) : null}
            {section !== null ? (
              <p className={title !== undefined ? styles.bannerSection : styles.bannerTitle}>
                <PlainText
                  text={section.text}
                  dir={section.dir}
                  {...(section.lang ? { lang: section.lang } : {})}
                  singleLine
                />
              </p>
            ) : null}
          </div>
          <div className={styles.headerEnd}>
            {themeSlot ?? null}
            {sectionsSlot ?? null}
            <div className={styles.slot}>{endSlot}</div>
          </div>
        </div>
        {below}
      </header>
    );
  }
  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <p className={styles.title}>
          {title !== undefined ? (
            <PlainText
              text={title}
              dir={docDir}
              {...(docLang ? { lang: docLang } : {})}
              singleLine
            />
          ) : null}
        </p>
        {counter}
        {themeSlot ?? null}
        {sectionsSlot ?? null}
        <div className={styles.slot}>{endSlot}</div>
      </div>
      {below}
    </header>
  );
}

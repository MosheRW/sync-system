import { type KeyboardEvent, useRef } from 'react';
import type { Messages } from '../i18n/en.js';
import { useI18n } from '../i18n/index.js';
import styles from './RepeatCounter.module.css';

/** First-strong isolate and pop (U+2068, U+2069): a label inside a name keeps its own order. */
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

/**
 * The `{verse}` part of names and announcements (design 7): the verse's own
 * label in an isolate, else "verse n" (its order among the page's verses).
 */
export function verseName(
  label: string | undefined,
  verseNumber: number,
  t: Messages,
  format: (template: string, values?: Readonly<Record<string, string | number>>) => string,
): string {
  if (label !== undefined) return `${FSI}${label.replace(/\s*[\r\n]+\s*/g, ' ')}${PDI}`;
  return format(t.repeatVerseN, { n: verseNumber });
}

export interface RepeatCounterProps {
  count: number;
  total: number;
  /** `interactive`: solo and the leader (a button); `readonly`: members (text). */
  mode: 'interactive' | 'readonly';
  /** The leader has counts not yet handed to a connected client (design 5.1). */
  pending: boolean;
  /** The `{verse}` text, from `verseName`. */
  verseName: string;
  onCount?: (() => void) | undefined;
  /** Gets the badge, so focus can go back to it when Reset goes (design 8.3). */
  onReset?: ((badge: HTMLButtonElement | null) => void) | undefined;
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={styles.icon}>
      <path d="M12 6v12M6 12h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={styles.icon}>
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Counter-clockwise arrow; mirrored in an RTL interface (design 9). */
function ResetIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={`${styles.icon} ${styles.resetIcon}`}
    >
      <path
        d="M5 12a7 7 0 1 0 2.05-4.95M5 4v4h4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The repeat counter (#124 design 4): a badge `c/N` beside a verse, and a
 * Reset next to it while `c > 0`. Interactive for the solo reader and the
 * leader (a real button), plain text for members. The counts are numbers in
 * React text children; the verse label is only in accessible-name strings
 * (security C4). It knows nothing about the group.
 */
export function RepeatCounter({
  count,
  total,
  mode,
  pending,
  verseName: verse,
  onCount,
  onReset,
}: RepeatCounterProps) {
  const { t, format, lang, dir } = useI18n();
  const badgeRef = useRef<HTMLButtonElement>(null);
  const done = count >= total;
  const fraction = (
    <span className={styles.fraction} dir="ltr">
      {`${count}/${total}`}
    </span>
  );

  if (mode === 'readonly') {
    const name = format(done ? t.repeatReadOnlyNameDone : t.repeatReadOnlyName, {
      verse,
      count,
      total,
    });
    return (
      <div className={styles.cluster} dir={dir} lang={lang}>
        <span
          className={`${styles.badge} ${styles.readonly} ${done ? styles.done : ''}`}
          data-repeat-badge=""
        >
          <span className="visually-hidden">{name}</span>
          <span className={styles.face} aria-hidden="true">
            {done ? <CheckIcon /> : null}
            {fraction}
          </span>
        </span>
      </div>
    );
  }

  const base = format(done ? t.repeatBadgeNameDone : t.repeatBadgeName, { verse, count, total });
  const name = pending ? `${base} ${t.repeatBadgeNamePending}` : base;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // A held key counts once (design F5): the browser's repeats are dropped.
    if ((event.key === 'Enter' || event.key === ' ') && event.repeat) event.preventDefault();
  };
  return (
    // `data-own-keys`: arrows, Space and Enter here never turn pages (design 8.3).
    <div className={styles.cluster} dir={dir} lang={lang} data-own-keys="">
      <button
        ref={badgeRef}
        type="button"
        className={`${styles.badge} ${done ? styles.done : ''}`}
        aria-label={name}
        aria-disabled={done ? true : undefined}
        data-repeat-badge=""
        onKeyDown={onKeyDown}
        onClick={() => {
          if (!done) onCount?.();
        }}
      >
        {done ? <CheckIcon /> : <PlusIcon />}
        {fraction}
        {pending ? <span className={styles.pending} aria-hidden="true" /> : null}
      </button>
      {count > 0 && onReset !== undefined ? (
        <button
          type="button"
          className={styles.reset}
          aria-label={format(t.repeatResetName, { verse })}
          onClick={() => onReset(badgeRef.current)}
        >
          <ResetIcon />
        </button>
      ) : null}
    </div>
  );
}

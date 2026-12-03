import { useI18n } from '../i18n/index.js';
import styles from './Flags.module.css';

export interface SectionsButtonProps {
  /** How many flags are on. */
  count: number;
  /** The What to show sheet is open. */
  expanded: boolean;
  onOpen: () => void;
}

/**
 * The header control for a book's flags (#123 design 5.1): only rendered for
 * books that declare flags. Below 640 px it shows the icon and the count;
 * the accessible name always carries the full text.
 */
export function SectionsButton({ count, expanded, onOpen }: SectionsButtonProps) {
  const { t, format } = useI18n();
  const name = count > 0 ? format(t.sectionsButtonName, { n: count }) : t.sectionsButton;
  return (
    <button
      type="button"
      className={styles.sectionsButton}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={name}
      onClick={onOpen}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false" className={styles.sectionsIcon}>
        <path
          d="M3 5h8M3 10h8M3 15h8M13 10l2 2 3-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className={styles.wide} aria-hidden="true">
        {count > 0 ? format(t.sectionsButtonOn, { n: count }) : t.sectionsButton}
      </span>
      {count > 0 ? (
        <span className={styles.narrow} aria-hidden="true">
          <bdi dir="ltr">{format('{n}', { n: count })}</bdi>
        </span>
      ) : null}
    </button>
  );
}

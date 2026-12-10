import type { MouseEvent } from 'react';
import { useI18n } from '../i18n/index.js';
import styles from './Notes.module.css';

export interface NoteMarkerProps {
  /** The note title button's DOM id (built from `useId()` and the index, never file text). */
  targetId: string;
  /** The note's index in the page's `notes` (an integer, N5). */
  index: number;
  /** Display number (ADR 0038 C1). */
  number: number;
  title: string;
  onActivate: (index: number, marker: HTMLAnchorElement) => void;
}

/**
 * A `[^id]` marker in the page text (#184 architecture 4.2, design 4.1): a
 * superscript number linking to its note. The link's fragment is the title
 * button's id; the default action never runs (the URL, history and the
 * join-link fragment handling stay untouched, security L2). The accessible
 * name "Note {n}: {title}" is a visually hidden text child, never an
 * attribute (N5).
 */
export function NoteMarker({ targetId, index, number, title, onActivate }: NoteMarkerProps) {
  const { t, format } = useI18n();
  const activate = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    onActivate(index, event.currentTarget);
  };
  return (
    <a href={`#${targetId}`} className={styles.marker} onClick={activate} data-note-ref={index}>
      <bdi dir="ltr" aria-hidden="true">
        {number}
      </bdi>
      <span className="visually-hidden">{format(t.notesMarkerName, { n: number, title })}</span>
    </a>
  );
}

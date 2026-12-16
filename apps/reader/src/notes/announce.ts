/** One leader note change to speak (design 4.4). */
export interface NoteMessage {
  /** The note index: a newer change of the same note replaces the older one. */
  readonly note: number;
  readonly text: string;
}

export interface NoteAnnouncer {
  push(message: NoteMessage): void;
  /** Drops what waits for one note (the banner speaks for it). */
  drop(note: number): void;
  /** Drops everything waiting and stops the timer (unmount, page or group change). */
  cancel(): void;
}

/** The coalescing window (design 4.4) and the global cap (security L1). */
export const NOTE_ANNOUNCE_WINDOW_MS = 1000;

/**
 * Leader note changes, spoken politely (#184 architecture 4.6). A change
 * waits one window: rapid toggles of the same note within it speak only the
 * final state. When the window ends only the latest waiting message is
 * spoken, so a leader toggling many notes gives at most one announcement per
 * second (security L1, N10). Pure: time and timers are injected.
 */
export function createNoteAnnouncer(
  schedule: (run: () => void, ms: number) => () => void,
  emit: (text: string) => void,
): NoteAnnouncer {
  const waiting = new Map<number, string>();
  let latest: number | null = null;
  let cancelTimer: (() => void) | null = null;

  const flush = () => {
    cancelTimer = null;
    const text = latest === null ? undefined : waiting.get(latest);
    waiting.clear();
    latest = null;
    if (text !== undefined) emit(text);
  };

  return {
    push(message) {
      waiting.set(message.note, message.text);
      latest = message.note;
      cancelTimer ??= schedule(flush, NOTE_ANNOUNCE_WINDOW_MS);
    },
    drop(note) {
      waiting.delete(note);
      if (latest === note) {
        // The newest waiting one left speaks instead (insertion order).
        latest = waiting.size === 0 ? null : [...waiting.keys()].at(-1)!;
      }
    },
    cancel() {
      cancelTimer?.();
      cancelTimer = null;
      waiting.clear();
      latest = null;
    },
  };
}

/** One remote count change to speak (design 8.2). */
export interface RemoteMessage {
  readonly text: string;
  /** The verse reached `N`: never dropped for a later non-completion. */
  readonly done: boolean;
}

export interface RemoteAnnouncer {
  push(message: RemoteMessage): void;
  /** Drops anything waiting and stops the timer (unmount, leaving the group). */
  cancel(): void;
}

/** At most one remote announcement per second (#124 AC17, security C10). */
export const REMOTE_ANNOUNCE_INTERVAL_MS = 1000;

/**
 * The throttle for count changes made by someone else (design 8.2): at most
 * one message per second; while changes come faster only the latest is kept
 * and spoken when the second has passed. A waiting completion is never
 * replaced by a non-completion and is spoken first; a newer non-completion
 * still follows it a second later. Pure: time and timers are injected.
 */
export function createRemoteAnnouncer(
  now: () => number,
  schedule: (run: () => void, ms: number) => () => void,
  emit: (text: string) => void,
): RemoteAnnouncer {
  let lastAt = Number.NEGATIVE_INFINITY;
  let done: RemoteMessage | null = null;
  let other: RemoteMessage | null = null;
  let cancelTimer: (() => void) | null = null;

  const speak = (message: RemoteMessage) => {
    lastAt = now();
    emit(message.text);
  };

  const flush = () => {
    cancelTimer = null;
    const next = done ?? other;
    if (next === null) return;
    if (next === done) done = null;
    else other = null;
    speak(next);
    if (done !== null || other !== null) wait();
  };

  const wait = () => {
    if (cancelTimer !== null) return;
    const left = Math.max(0, lastAt + REMOTE_ANNOUNCE_INTERVAL_MS - now());
    cancelTimer = schedule(flush, left);
  };

  return {
    push(message) {
      if (message.done) {
        done = message;
        // An older non-completion is superseded by the completion.
        other = null;
      } else {
        other = message;
      }
      if (cancelTimer === null && now() - lastAt >= REMOTE_ANNOUNCE_INTERVAL_MS) {
        flush();
        return;
      }
      wait();
    },
    cancel() {
      cancelTimer?.();
      cancelTimer = null;
      done = null;
      other = null;
    },
  };
}

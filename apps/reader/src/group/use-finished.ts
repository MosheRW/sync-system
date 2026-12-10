import { type Finished, useConnection, useFinished } from '@mosherw/sync-system-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Messages } from '../i18n/en.js';
import { clampRetryAfter } from './leader-errors.js';

/** How long the count must stay "everyone" before it is announced (design 6). */
export const ALL_FINISHED_STABLE_MS = 1000;
/** The rate-limit note's time when the server gave none. */
export const TOO_FAST_NOTE_MS = 3000;

export interface FinishedRowOptions {
  readonly isLeader: boolean;
  /** Member: the page shown is the group's page (design flow 8). */
  readonly onGroupPage: boolean;
  /** Leader: previewing pages; the count is hidden (design leader flow 3). */
  readonly previewing: boolean;
  /** The group's page; a change starts a new "everyone has finished" round. */
  readonly groupIndex: number | null;
  readonly announce: (text: string) => void;
  readonly t: Pick<Messages, 'announceFinishedAll' | 'announceFinishedMemberOff'>;
  /** Focus goes to the article when the focused button disappears (design flow 7). */
  readonly focusArticle: () => void;
}

export interface FinishedRow {
  /** The member's button is in the nav row. */
  readonly showButton: boolean;
  /** The leader's count is in the nav row (and in the Group sheet). */
  readonly showCount: boolean;
  readonly pressed: boolean;
  /** A press is in flight: clicks are ignored (design 5, Sending). */
  readonly sending: boolean;
  /** Not connected: the button is inactive and unpressed (design 5). */
  readonly offline: boolean;
  /** "Too fast. Try again in a moment." under the row. */
  readonly tooFast: boolean;
  readonly count: { readonly finished: number; readonly total: number } | null;
  readonly press: () => void;
  /** Tracks focus on the button, for the focus move when it goes. */
  readonly onButtonFocus: (focused: boolean) => void;
  readonly finished: Finished;
}

/**
 * The finished button's reader logic (#185 architecture 5.5, design 2, 6):
 * what the nav row shows, the rate-limit note, the single "Everyone has
 * finished this page." announcement and the member's switch-off one. Called
 * once per reading screen, so the announcements fire once, not per view.
 */
export function useFinishedRow(options: FinishedRowOptions): FinishedRow {
  const { isLeader, onGroupPage, previewing, groupIndex, announce, t, focusArticle } = options;
  const finished = useFinished();
  const connection = useConnection();
  const offline = connection.status !== 'connected';
  const { supported, enabled, pressed, count } = finished;
  const on = supported && enabled;
  const showButton = on && !isLeader && onGroupPage;
  const showCount = on && isLeader && !previewing && count !== null && count.total > 0;

  // The rate-limit note: cleared after the server's wait or the next success.
  const [tooFast, setTooFast] = useState(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearNote = useCallback(() => {
    if (noteTimer.current !== null) clearTimeout(noteTimer.current);
    noteTimer.current = null;
    setTooFast(false);
  }, []);
  useEffect(
    () => () => {
      if (noteTimer.current !== null) clearTimeout(noteTimer.current);
    },
    [],
  );
  const { setFinished } = finished;
  const sending = setFinished.pending;
  const press = useCallback(() => {
    if (sending || offline || !showButton) return;
    void setFinished.run(!pressed).then((result) => {
      if (result.ok) {
        clearNote();
        return;
      }
      if (result.error.code !== 'RATE_LIMITED') return;
      const details = result.error.details as { retryAfterMs?: unknown } | undefined;
      const wait = clampRetryAfter(details?.retryAfterMs) ?? TOO_FAST_NOTE_MS;
      if (noteTimer.current !== null) clearTimeout(noteTimer.current);
      setTooFast(true);
      noteTimer.current = setTimeout(() => {
        noteTimer.current = null;
        setTooFast(false);
      }, wait);
    });
  }, [sending, offline, showButton, pressed, setFinished, clearNote]);

  // Member: the leader switched it off (design flow 7). Nothing is said when it comes back.
  const buttonFocused = useRef(false);
  const onButtonFocus = useCallback((focused: boolean) => {
    buttonFocused.current = focused;
  }, []);
  const wasOn = useRef(on);
  useEffect(() => {
    const before = wasOn.current;
    wasOn.current = on;
    if (isLeader || !supported || !before || on) return;
    clearNote();
    announce(t.announceFinishedMemberOff);
    if (buttonFocused.current) {
      buttonFocused.current = false;
      focusArticle();
    }
  }, [on, isLeader, supported, announce, t.announceFinishedMemberOff, focusArticle, clearNote]);
  // Off the group's page the button goes too; focus must not be lost.
  useEffect(() => {
    if (showButton || !buttonFocused.current) return;
    buttonFocused.current = false;
    focusArticle();
  }, [showButton, focusArticle]);

  // Leader: "Everyone has finished this page." once per page, after 1 s
  // stable, never at 0 (design 6). A drop and rise on the same page is
  // not repeated.
  const all = showCount && count !== null && count.finished === count.total;
  const announcedFor = useRef<number | null>(null);
  useEffect(() => {
    announcedFor.current = null;
  }, [groupIndex]);
  useEffect(() => {
    if (!all || groupIndex === null || announcedFor.current === groupIndex) return undefined;
    const timer = setTimeout(() => {
      announcedFor.current = groupIndex;
      announce(t.announceFinishedAll);
    }, ALL_FINISHED_STABLE_MS);
    return () => clearTimeout(timer);
  }, [all, groupIndex, announce, t.announceFinishedAll]);

  return {
    showButton,
    showCount,
    pressed: offline ? false : pressed,
    sending,
    offline,
    tooFast: showButton && tooFast,
    count: showCount ? count : null,
    press,
    onButtonFocus,
    finished,
  };
}

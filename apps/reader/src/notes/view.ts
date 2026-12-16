/**
 * What the page needs to draw its notes (#184 architecture 4.4): one object
 * from `ReadingScreen` (solo) or the group code, passed to `PageView`, like
 * `RepeatView`. Notes are addressed by page index and note index (the
 * note's position in the page's `notes`), never by ID.
 */
export interface NotesView {
  isOpen(pageIndex: number, noteIndex: number): boolean;
  /** "Only on your screen" (members only): a local state that differs from the leader's. */
  isLocal(pageIndex: number, noteIndex: number): boolean;
  /** The row glows after a leader change (members, 2 s). */
  glowing(pageIndex: number, noteIndex: number): boolean;
  toggle(pageIndex: number, noteIndex: number): void;
  /** From a marker or "Show": opens, never closes. */
  open(pageIndex: number, noteIndex: number): void;
  readonly role: 'solo' | 'leader' | 'member';
  /** A previewing leader: toggles are local and nothing is sent (design D4). */
  readonly previewing: boolean;
  /**
   * The reader asked to see a note from elsewhere (the banner's "Show"): the
   * page opens it, scrolls to it and focuses it, once per `id` (#184 D5).
   */
  readonly reveal?: {
    readonly pageIndex: number;
    readonly noteIndex: number;
    readonly id: number;
  } | null;
}

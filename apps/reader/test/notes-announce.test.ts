import { describe, expect, it } from 'vitest';
import { NOTE_ANNOUNCE_WINDOW_MS, createNoteAnnouncer } from '../src/notes/announce.js';

// The leader note announcement coalescer (#184 design 4.4, security L1).

function harness() {
  const spoken: string[] = [];
  let pending: { run: () => void; ms: number } | null = null;
  const announcer = createNoteAnnouncer(
    (run, ms) => {
      pending = { run, ms };
      return () => {
        pending = null;
      };
    },
    (text) => spoken.push(text),
  );
  const tick = () => {
    const current = pending;
    pending = null;
    current?.run();
  };
  return { announcer, spoken, tick, pending: () => pending };
}

describe('note announcer', () => {
  it('speaks a change after the window', () => {
    const h = harness();
    h.announcer.push({ note: 1, text: 'opened 1' });
    expect(h.spoken).toEqual([]);
    expect(h.pending()!.ms).toBe(NOTE_ANNOUNCE_WINDOW_MS);
    h.tick();
    expect(h.spoken).toEqual(['opened 1']);
  });

  it('speaks only the final state of rapid toggles of one note', () => {
    const h = harness();
    h.announcer.push({ note: 1, text: 'opened 1' });
    h.announcer.push({ note: 1, text: 'closed 1' });
    h.announcer.push({ note: 1, text: 'opened 1 again' });
    h.tick();
    expect(h.spoken).toEqual(['opened 1 again']);
  });

  it('speaks at most one change per window across notes (L1)', () => {
    const h = harness();
    for (let i = 0; i < 20; i++) h.announcer.push({ note: i, text: `opened ${i}` });
    h.tick();
    expect(h.spoken).toEqual(['opened 19']);
    expect(h.pending()).toBeNull();
  });

  it('drops a note the banner speaks for', () => {
    const h = harness();
    h.announcer.push({ note: 1, text: 'closed 1' });
    h.announcer.push({ note: 2, text: 'opened 2' });
    h.announcer.drop(2);
    h.tick();
    expect(h.spoken).toEqual(['closed 1']);
  });

  it('cancel drops everything and stops the timer', () => {
    const h = harness();
    h.announcer.push({ note: 1, text: 'opened 1' });
    h.announcer.cancel();
    expect(h.pending()).toBeNull();
    h.tick();
    expect(h.spoken).toEqual([]);
  });
});

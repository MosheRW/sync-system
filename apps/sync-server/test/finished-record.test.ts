// #185: the finished flags on the group record, their helpers and their
// Redis encoding (ADR 0039, security C7, C8, F5).
import { describe, expect, it } from 'vitest';
import {
  finishedCount,
  initialFinished,
  memberIds,
  withFinished,
  withoutFinished,
} from '../src/groups/group-store.js';
import {
  MAX_STORED_FINISHED_PIDS,
  decodeGroup,
  encodeDocument,
  encodePosition,
} from '../src/storage/redis/document.js';
import { ID, record } from './contracts/group-store.js';

describe('finished helpers (#185)', () => {
  it('starts on, at round 0, with no flag', () => {
    expect(initialFinished()).toEqual({ enabled: true, round: 0, pids: [] });
    expect(initialFinished(false)).toEqual({ enabled: false, round: 0, pids: [] });
  });

  it('counts only attached members, never the leader', () => {
    const r = record({
      participantIds: ['leader', 'a', 'b', 'c'],
      finished: { enabled: true, round: 2, pids: ['a', 'gone', 'leader'] },
    });
    expect(memberIds(r)).toEqual(['a', 'b', 'c']);
    expect(finishedCount(r)).toEqual({ finished: 1, total: 3 });
    expect(finishedCount(record())).toEqual({ finished: 0, total: 0 });
  });

  it('sets a flag sorted and without duplicates, and clears it', () => {
    let flags = initialFinished();
    flags = withFinished(flags, 'b', true);
    flags = withFinished(flags, 'a', true);
    flags = withFinished(flags, 'b', true);
    expect(flags.pids).toEqual(['a', 'b']);
    expect(withFinished(flags, 'a', false).pids).toEqual(['b']);
  });

  it('drops the given pids and any pid that is not an attached member', () => {
    const r = record({
      participantIds: ['leader', 'a', 'b'],
      finished: { enabled: true, round: 1, pids: ['a', 'b', 'leader', 'x'] },
    });
    expect(withoutFinished(r, ['b'])).toEqual({ enabled: true, round: 1, pids: ['a'] });
    const clean = { enabled: true, round: 1, pids: ['a'] };
    expect(withoutFinished({ ...r, finished: clean }, [])).toBe(clean);
  });
});

describe('Redis encoding of the finished flags (#185, C8)', () => {
  const group = record({
    participantIds: ['leader', 'a', 'b'],
    finished: { enabled: false, round: 5, pids: ['a'] },
  });

  it('keeps the switch in the document and the round and flags in the position key', () => {
    const doc = encodeDocument(group, undefined);
    const pos = encodePosition(group);
    expect(
      (JSON.parse(doc) as { record: { finishedEnabled: unknown } }).record.finishedEnabled,
    ).toBe(false);
    expect(doc).not.toContain('"pids"');
    expect(doc).not.toContain('"round"');
    expect((JSON.parse(pos) as { finished: unknown }).finished).toEqual({ round: 5, pids: ['a'] });
    const decoded = decodeGroup('app-a', ID, doc, pos);
    expect(decoded !== 'invalid' && decoded.record).toEqual(group);
  });

  it('a press changes only the position key', () => {
    const pressed = { ...group, finished: { ...group.finished, pids: ['a', 'b'] } };
    expect(encodeDocument(pressed, undefined)).toBe(encodeDocument(group, undefined));
    expect(encodePosition(pressed)).not.toBe(encodePosition(group));
  });

  it('decodes values stored before the feature to the defaults', () => {
    const doc = JSON.parse(encodeDocument(group, undefined)) as {
      record: Record<string, unknown>;
    };
    delete doc.record.finishedEnabled;
    const pos = JSON.stringify({ at: 1, position: { has: false } });
    const decoded = decodeGroup('app-a', ID, JSON.stringify(doc), pos);
    expect(decoded !== 'invalid' && decoded.record.finished).toEqual({
      enabled: true,
      round: 0,
      pids: [],
    });
  });

  it('keeps only attached members, sorted and unique, and caps the stored list (F5)', () => {
    const doc = encodeDocument(group, undefined);
    const pos = (pids: string[]) =>
      JSON.stringify({ at: 1, position: { has: false }, finished: { round: 1, pids } });
    const decoded = decodeGroup('app-a', ID, doc, pos(['b', 'x', 'a', 'b', 'leader']));
    expect(decoded !== 'invalid' && decoded.record.finished.pids).toEqual(['a', 'b']);
    const many = Array.from({ length: MAX_STORED_FINISHED_PIDS + 1 }, (_, i) => `p${i}`);
    expect(decodeGroup('app-a', ID, doc, pos(many))).toBe('invalid');
    expect(decodeGroup('app-a', ID, doc, pos(['']))).toBe('invalid');
  });
});

describe('the memory store keeps the finished invariants (#185, C7)', () => {
  it('a leadership change drops the new leader flag', async () => {
    const { InMemoryGroupStore } = await import('../src/groups/in-memory-group-store.js');
    const store = new InMemoryGroupStore();
    await store.create(
      record({
        participantIds: ['leader', 'a', 'b'],
        finished: { enabled: true, round: 1, pids: ['a', 'b'] },
      }),
    );
    const updated = await store.patch('app-a', ID, { leaderId: 'a' });
    expect(updated!.finished.pids).toEqual(['b']);
  });
});

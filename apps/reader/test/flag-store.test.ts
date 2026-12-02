import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ContentDocument } from '../src/content/schema.js';
import { MAX_STORED_LENGTH, createFlagStore, flagKey } from '../src/flags/flag-store.js';
import { declaredFlags, useFlags } from '../src/flags/use-flags.js';
import {
  type StorageLike,
  safeLocalStorage,
  safeSessionStorage,
  safeStorage,
} from '../src/group/session-store.js';
import { MemoryStorage, THROWING_STORAGE } from './helpers/storage.js';

const KEY = 'reader:v1:flags:acme/book';
const DECLARED = ['morning', 'evening'];

describe('safeStorage (ADR 0009, ADR 0027)', () => {
  it('returns null when the lookup throws or the probe read throws', () => {
    expect(
      safeStorage(() => {
        throw new DOMException('blocked', 'SecurityError');
      }),
    ).toBeNull();
    expect(safeStorage(() => THROWING_STORAGE)).toBeNull();
    expect(safeStorage(() => null)).toBeNull();
  });

  it('probes with the given key', () => {
    const seen: string[] = [];
    const storage = new MemoryStorage();
    const spy: StorageLike = {
      getItem: (key) => {
        seen.push(key);
        return storage.getItem(key);
      },
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: (key) => storage.removeItem(key),
    };
    safeStorage(() => spy, 'probe-key');
    expect(seen).toEqual(['probe-key']);
  });

  it('keeps safeSessionStorage and adds safeLocalStorage with the same guard', () => {
    const memory = new MemoryStorage();
    const session = safeSessionStorage(() => memory)!;
    session.setItem('a', '1');
    expect(memory.getItem('a')).toBe('1');
    const local = safeLocalStorage(() => memory)!;
    expect(local.getItem('a')).toBe('1');
    expect(safeLocalStorage(() => THROWING_STORAGE)).toBeNull();
  });

  it('finds the real localStorage in the browser environment', () => {
    expect(safeLocalStorage()).not.toBeNull();
  });
});

describe('createFlagStore (ADR 0027, #123 AC15)', () => {
  it('uses the key reader:v1:flags:<contentId>', () => {
    expect(flagKey('acme/book')).toBe(KEY);
  });

  it('writes {"v":1,"on":[...]} and reads it back in the book order', () => {
    const memory = new MemoryStorage();
    const store = createFlagStore(memory);
    expect(store.persistent).toBe(true);
    expect(store.write('acme/book', ['evening', 'morning'])).toBe(true);
    expect(memory.getItem(KEY)).toBe('{"v":1,"on":["evening","morning"]}');
    expect(store.read('acme/book', DECLARED)).toEqual(['morning', 'evening']);
  });

  it('writes nothing for a book until a flag is on, and removes the key when none is', () => {
    const memory = new MemoryStorage();
    const store = createFlagStore(memory);
    expect(store.read('acme/book', DECLARED)).toEqual([]);
    expect(memory.keys()).toEqual([]);
    store.write('acme/book', ['morning']);
    expect(memory.keys()).toEqual([KEY]);
    expect(store.write('acme/book', [])).toBe(true);
    expect(memory.keys()).toEqual([]);
  });

  it('ignores stored IDs the book does not declare', () => {
    const memory = new MemoryStorage();
    memory.setItem(KEY, '{"v":1,"on":["morning","gone"]}');
    expect(createFlagStore(memory).read('acme/book', DECLARED)).toEqual(['morning']);
  });

  it.each([
    ['not JSON', '{'],
    ['wrong version', '{"v":2,"on":["morning"]}'],
    ['extra field', '{"v":1,"on":["morning"],"x":1}'],
    ['on not a list', '{"v":1,"on":"morning"}'],
    ['an invalid ID', '{"v":1,"on":["Morning"]}'],
    ['a long ID', `{"v":1,"on":["${'a'.repeat(33)}"]}`],
    ['a duplicate', '{"v":1,"on":["morning","morning"]}'],
    ['too many', JSON.stringify({ v: 1, on: Array.from({ length: 33 }, (_, i) => `f${i}`) })],
    ['a prototype key', '{"__proto__":{"v":1},"on":[]}'],
    ['null', 'null'],
    ['far too long', `{"v":1,"on":[],"pad":"${'x'.repeat(5000)}"}`],
  ])('deletes an invalid stored value: %s', (_name, raw) => {
    const memory = new MemoryStorage();
    memory.setItem(KEY, raw);
    expect(createFlagStore(memory).read('acme/book', DECLARED)).toEqual([]);
    expect(memory.getItem(KEY)).toBeNull();
  });

  it('deletes a value over 4 KiB without parsing it, and reads one at the cap', () => {
    const memory = new MemoryStorage();
    const value = (length: number) => {
      const base = '{"v":1,"on":["morning"]}';
      return base.slice(0, -1) + ' '.repeat(length - base.length) + '}';
    };
    memory.setItem(KEY, value(MAX_STORED_LENGTH));
    expect(createFlagStore(memory).read('acme/book', DECLARED)).toEqual(['morning']);
    memory.setItem(KEY, value(MAX_STORED_LENGTH + 1));
    expect(createFlagStore(memory).read('acme/book', DECLARED)).toEqual([]);
    expect(memory.getItem(KEY)).toBeNull();
  });

  it('never writes an invalid or repeated ID', () => {
    const memory = new MemoryStorage();
    createFlagStore(memory).write('acme/book', ['morning', 'morning', 'Bad ID', '']);
    expect(memory.getItem(KEY)).toBe('{"v":1,"on":["morning"]}');
  });

  it('reports a write that did not stick (full or blocked storage)', () => {
    const guarded = safeStorage(() => ({
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: () => undefined,
    }));
    const store = createFlagStore(guarded);
    expect(store.write('acme/book', ['morning'])).toBe(false);
  });

  it('without storage: not persistent, reads nothing, saves nothing', () => {
    const store = createFlagStore(null);
    expect(store.persistent).toBe(false);
    expect(store.read('acme/book', DECLARED)).toEqual([]);
    expect(store.write('acme/book', ['morning'])).toBe(false);
  });
});

function doc(flags?: { id: string; label: string }[], contentId = 'acme/book'): ContentDocument {
  return {
    schemaVersion: 2,
    contentId,
    ...(flags ? { flags } : {}),
    pages: [{ blocks: [{ text: 'x' }] }],
  };
}

const FLAGS = [
  { id: 'morning', label: 'Morning' },
  { id: 'evening', label: 'Evening' },
];

describe('useFlags (#123 AC14-AC16)', () => {
  it('lists the declared flags; none for v1 or a book without flags', () => {
    expect(declaredFlags(doc(FLAGS))).toEqual(FLAGS);
    expect(declaredFlags(doc())).toEqual([]);
    expect(
      declaredFlags({ schemaVersion: 1, contentId: 'a/b', pages: [{ blocks: [{ text: '' }] }] }),
    ).toEqual([]);
  });

  it('starts from the store, toggles, hides all, and saves each change', () => {
    const memory = new MemoryStorage();
    memory.setItem(KEY, '{"v":1,"on":["evening"]}');
    const store = createFlagStore(memory);
    const { result } = renderHook(() => useFlags(doc(FLAGS), store));
    expect([...result.current.on]).toEqual(['evening']);
    expect(result.current.persistent).toBe(true);

    act(() => result.current.toggle('morning'));
    expect([...result.current.on]).toEqual(['morning', 'evening']);
    expect(memory.getItem(KEY)).toBe('{"v":1,"on":["morning","evening"]}');

    act(() => result.current.set('evening', false));
    expect([...result.current.on]).toEqual(['morning']);

    act(() => result.current.hideAll());
    expect(result.current.on.size).toBe(0);
    expect(memory.getItem(KEY)).toBeNull();
  });

  it('ignores an ID the book does not declare', () => {
    const memory = new MemoryStorage();
    const { result } = renderHook(() => useFlags(doc(FLAGS), createFlagStore(memory)));
    act(() => result.current.set('other', true));
    expect(result.current.on.size).toBe(0);
    expect(memory.keys()).toEqual([]);
  });

  it('keeps working in memory without storage, and says so', () => {
    const { result } = renderHook(() => useFlags(doc(FLAGS), createFlagStore(null)));
    expect(result.current.persistent).toBe(false);
    act(() => result.current.toggle('morning'));
    expect([...result.current.on]).toEqual(['morning']);
  });

  it('turns persistent off after a failed write', () => {
    const store = createFlagStore(
      safeStorage(() => ({
        getItem: () => null,
        setItem: () => {
          throw new DOMException('full', 'QuotaExceededError');
        },
        removeItem: () => undefined,
      })),
    );
    const { result } = renderHook(() => useFlags(doc(FLAGS), store));
    expect(result.current.persistent).toBe(true);
    act(() => result.current.toggle('morning'));
    expect([...result.current.on]).toEqual(['morning']);
    expect(result.current.persistent).toBe(false);
  });

  it('starts again from the store for another book', () => {
    const memory = new MemoryStorage();
    memory.setItem('reader:v1:flags:acme/other', '{"v":1,"on":["morning"]}');
    const store = createFlagStore(memory);
    const { result, rerender } = renderHook(({ d }) => useFlags(d, store), {
      initialProps: { d: doc(FLAGS) },
    });
    expect(result.current.on.size).toBe(0);
    rerender({ d: doc(FLAGS, 'acme/other') });
    expect([...result.current.on]).toEqual(['morning']);
  });

  it('never reads storage for a book without flags', () => {
    const memory = new MemoryStorage();
    let reads = 0;
    const counting: StorageLike = {
      getItem: (key) => {
        reads++;
        return memory.getItem(key);
      },
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
    };
    renderHook(() => useFlags(doc(), createFlagStore(counting)));
    expect(reads).toBe(0);
  });
});

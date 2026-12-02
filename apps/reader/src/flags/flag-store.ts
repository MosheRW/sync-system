import { CONTENT_LIMITS_V2 } from '../content/limits.js';
import { isFlagId } from '../content/schema-v2.js';
import { z } from '../content/zod.js';
import type { StorageLike } from '../group/session-store.js';

/**
 * The reader's flag choices, per book, on this device (ADR 0027): the only
 * module that keeps anything in `localStorage`. The storage it is given is
 * already guarded (`safeLocalStorage()`). Stored values are untrusted: a
 * strict codec on read, and an invalid value is deleted. IDs the book does
 * not declare are ignored. No key is written until a flag is turned on, and
 * the key is removed when every flag is off.
 */

/** `reader:v1:flags:<contentId>`, from the validated content ID only. */
export function flagKey(contentId: string): string {
  return `reader:v1:flags:${contentId}`;
}

/**
 * Longest stored value parsed at all (security C10: 4 KiB). A valid value is
 * at most about 1.2 KiB: 32 IDs of 32 characters, quoted, plus the envelope.
 */
export const MAX_STORED_LENGTH = 4096;

const storedSchema = z.strictObject({
  v: z.literal(1),
  on: z
    .array(z.string().refine(isFlagId))
    .max(CONTENT_LIMITS_V2.flags)
    .refine((ids) => new Set(ids).size === ids.length),
});

export interface FlagStore {
  /**
   * False without storage: choices last until the page closes (design 7.2
   * `flagsNotSaved`).
   */
  readonly persistent: boolean;
  /** The stored on-flags this book declares, in the book's order. */
  read(contentId: string, declared: readonly string[]): string[];
  /**
   * Saves the on-flags (removes the key when none is on). Returns `false`
   * when the value could not be saved (storage full or blocked).
   */
  write(contentId: string, on: readonly string[]): boolean;
}

export function createFlagStore(storage: StorageLike | null): FlagStore {
  if (storage === null) {
    return { persistent: false, read: () => [], write: () => false };
  }
  const store = storage;

  const readStored = (key: string): readonly string[] => {
    const raw = store.getItem(key);
    if (raw === null) return [];
    if (raw.length > MAX_STORED_LENGTH) {
      store.removeItem(key);
      return [];
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      store.removeItem(key);
      return [];
    }
    const parsed = storedSchema.safeParse(value);
    if (!parsed.success) {
      store.removeItem(key);
      return [];
    }
    return parsed.data.on;
  };

  return {
    persistent: true,
    read: (contentId, declared) => {
      const stored = new Set(readStored(flagKey(contentId)));
      return declared.filter((id) => stored.has(id));
    },
    write: (contentId, on) => {
      const key = flagKey(contentId);
      const ids = [...new Set(on.filter(isFlagId))].slice(0, CONTENT_LIMITS_V2.flags);
      if (ids.length === 0) {
        store.removeItem(key);
        return store.getItem(key) === null;
      }
      const value = JSON.stringify({ v: 1, on: ids });
      store.setItem(key, value);
      // The guard swallows write errors; reading back tells whether it stuck.
      return store.getItem(key) === value;
    },
  };
}

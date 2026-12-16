import type { ActionResult, JsonValue } from '@mosherw/sync-system-react';
import { describe, expect, it } from 'vitest';
import { sendSamePage } from '../src/group/same-page.js';

// The same-page send helper (#184, ADR 0038 F1, security N9): the option
// must reach `updatePosition` (#185, ADR 0039), so it cannot be lost when
// #185 merges.

function fake() {
  const calls: unknown[][] = [];
  const position = {
    updatePosition: (...args: [JsonValue, ...unknown[]]): ActionResult<void> => {
      calls.push(args);
      return { ok: true, value: undefined };
    },
  };
  return { position, calls };
}

describe('sendSamePage', () => {
  it('passes keepFinished: true for the group page', () => {
    const { position, calls } = fake();
    const value = { v: 3, pageIndex: 2, notes: [1] };
    expect(sendSamePage(position, value, 2, 2)).toEqual({ ok: true, value: undefined });
    expect(calls).toEqual([[value, { keepFinished: true }]]);
  });

  it('passes keepFinished: false for another page or an unknown group page', () => {
    const { position, calls } = fake();
    sendSamePage(position, { v: 1, pageIndex: 1 }, 1, 2);
    sendSamePage(position, { v: 1, pageIndex: 1 }, 1, null);
    expect(calls.map((args) => args[1])).toEqual([
      { keepFinished: false },
      { keepFinished: false },
    ]);
  });
});

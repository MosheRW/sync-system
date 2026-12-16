import { describe, expect, it, vi } from 'vitest';
import {
  LAST_LINE_MIN_FILL,
  type LastLineMeasure,
  type RectLike,
  decideLastLine,
  fitLastLines,
  lastLineFill,
  runLastLinePass,
} from '../src/layout/last-line.js';

// The short-last-line rule (#183 design 4.1, architecture 4.4). Synthetic
// rects: lines are 20px tall, the line box 300px wide.

function rect(line: number, left: number, right: number): RectLike {
  return { top: line * 20, bottom: line * 20 + 20, left, right };
}

describe('lastLineFill', () => {
  it('a one-line element is its own last line', () => {
    expect(lastLineFill([rect(0, 0, 150)], 300)).toBe(0.5);
    expect(lastLineFill([rect(0, 0, 60)], 300)).toBe(0.2);
  });

  it('measures only the last of many lines, in any rect order', () => {
    const rects = [rect(2, 0, 90), rect(0, 0, 300), rect(1, 0, 300)];
    expect(lastLineFill(rects, 300)).toBe(0.3);
  });

  it('joins several fragments on the last line (label, text, separator)', () => {
    const rects = [rect(0, 0, 300), rect(1, 0, 20), rect(1, 24, 100), rect(1, 100, 180)];
    expect(lastLineFill(rects, 300)).toBe(0.6);
  });

  it('measures RTL lines from their leftmost start to their rightmost end', () => {
    const rects = [rect(0, 0, 300), rect(1, 200, 300), rect(1, 120, 196)];
    expect(lastLineFill(rects, 300)).toBeCloseTo(180 / 300);
  });

  it('keeps a fragment a little higher on the same line (within half a line)', () => {
    const lower = { top: 22, bottom: 42, left: 0, right: 100 };
    const higher = { top: 16, bottom: 36, left: 100, right: 200 };
    expect(lastLineFill([rect(0, 0, 300), lower, higher], 300)).toBeCloseTo(200 / 300);
  });

  it('ignores empty rects and returns 0 with nothing to measure', () => {
    expect(lastLineFill([], 300)).toBe(0);
    expect(lastLineFill([rect(0, 10, 10)], 300)).toBe(0);
    expect(lastLineFill([rect(0, 0, 300), rect(3, 40, 40)], 300)).toBe(1);
    expect(lastLineFill([rect(0, 0, 100)], 0)).toBe(0);
    expect(lastLineFill([rect(0, 0, 100)], Number.NaN)).toBe(0);
  });
});

describe('decideLastLine', () => {
  it('fills from 50% up, keeps to the start side below', () => {
    expect(LAST_LINE_MIN_FILL).toBe(0.5);
    expect(decideLastLine(0.5)).toBe('fill');
    expect(decideLastLine(0.4999)).toBe('start');
    expect(decideLastLine(1)).toBe('fill');
    expect(decideLastLine(0)).toBe('start');
    expect(decideLastLine(Number.NaN)).toBe('start');
  });
});

function fakeMeasure(fills: Map<HTMLElement, number>): LastLineMeasure & { calls: number } {
  const measure = {
    calls: 0,
    rects(target: HTMLElement) {
      measure.calls++;
      const fill = fills.get(target) ?? 0;
      return [rect(0, 0, 300), rect(1, 0, 300 * fill)];
    },
    lineBox: () => 300,
  };
  return measure;
}

describe('runLastLinePass', () => {
  it('sets data-last-line="fill" only where the last line is long enough', () => {
    const long = document.createElement('p');
    const short = document.createElement('p');
    runLastLinePass(
      [long, short],
      fakeMeasure(
        new Map([
          [long, 0.8],
          [short, 0.2],
        ]),
      ),
    );
    expect(long.getAttribute('data-last-line')).toBe('fill');
    expect(short.hasAttribute('data-last-line')).toBe(false);
  });

  it('starts from start alignment: a stale fill is removed before measuring', () => {
    const el = document.createElement('p');
    el.setAttribute('data-last-line', 'fill');
    let seen: string | null = 'unset';
    runLastLinePass([el], {
      rects(target) {
        seen = target.getAttribute('data-last-line');
        return [rect(0, 0, 30)];
      },
      lineBox: () => 300,
    });
    expect(seen).toBeNull();
    expect(el.hasAttribute('data-last-line')).toBe(false);
  });

  it('measures each of 1000 targets exactly once (linear, one batch)', () => {
    const targets = Array.from({ length: 1000 }, () => document.createElement('p'));
    const measure = fakeMeasure(new Map(targets.map((t, i) => [t, i % 2 === 0 ? 0.9 : 0.1])));
    const removeSpy = vi.spyOn(Element.prototype, 'removeAttribute');
    runLastLinePass(targets, measure);
    expect(measure.calls).toBe(1000);
    expect(removeSpy).toHaveBeenCalledTimes(1000);
    removeSpy.mockRestore();
    expect(targets.filter((t) => t.hasAttribute('data-last-line'))).toHaveLength(500);
  });

  it('only finds targets by the constant attribute (C4)', () => {
    const root = document.createElement('article');
    for (const [tag, target] of [
      ['p', true],
      ['p', false],
      ['span', true],
    ] as const) {
      const el = document.createElement(tag);
      if (target) el.setAttribute('data-justify-target', '');
      root.append(el);
    }
    const measure = fakeMeasure(new Map());
    fitLastLines(root, measure);
    expect(measure.calls).toBe(2);
  });

  it('sets nothing with the real measurement in jsdom (no layout)', () => {
    const root = document.createElement('article');
    const p = document.createElement('p');
    p.setAttribute('data-justify-target', '');
    p.textContent = 'Rain falls softly on the stones by the old bridge.';
    root.append(p);
    document.body.append(root);
    fitLastLines(root);
    expect(p.hasAttribute('data-last-line')).toBe(false);
    root.remove();
  });
});

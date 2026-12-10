// The short-last-line rule of the spread layout (#183 design 4.1, D3). Pure:
// rectangles in, a decision out. CSS cannot see line lengths, so the app
// measures each justified element's last line while it is start-aligned and
// turns full justify on for that line only when it is long enough.

/** A last line shorter than this share of the line box keeps to the start side. */
export const LAST_LINE_MIN_FILL = 0.5;

export type LastLine = 'fill' | 'start';

/** The parts of a `DOMRect` the rule reads (horizontal writing only). */
export interface RectLike {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/**
 * The share of the line box the last line's text takes, 0-1 (or more when a
 * rect overflows). `rects` are the client rects of the element's text (in
 * any order). The last line is every rect whose bottom is within half a line
 * of the lowest rect's bottom; its width is from the leftmost start to the
 * rightmost end of those rects. A one-line element is its own last line.
 * Empty rects (zero width) are ignored; no rects, or no line box, give 0.
 */
export function lastLineFill(rects: readonly RectLike[], lineBoxInlineSize: number): number {
  if (!(lineBoxInlineSize > 0)) return 0;
  let last: RectLike | undefined;
  for (const rect of rects) {
    if (!(rect.right - rect.left > 0)) continue;
    if (last === undefined || rect.bottom > last.bottom) last = rect;
  }
  if (last === undefined) return 0;
  const half = (last.bottom - last.top) / 2;
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    if (!(rect.right - rect.left > 0)) continue;
    if (last.bottom - rect.bottom > half) continue;
    start = Math.min(start, rect.left);
    end = Math.max(end, rect.right);
  }
  return (end - start) / lineBoxInlineSize;
}

/** `fill` (justify the last line too) from `LAST_LINE_MIN_FILL` up, else `start`. */
export function decideLastLine(fill: number): LastLine {
  return fill >= LAST_LINE_MIN_FILL ? 'fill' : 'start';
}

/** How the pass measures one target. Injected in tests. */
export interface LastLineMeasure {
  /** The client rects of the target's text. */
  rects(target: HTMLElement): readonly RectLike[];
  /** The target's line box (content box) inline size, in CSS px. */
  lineBox(target: HTMLElement): number;
}

/** The browser measurement: a `Range` over the target's contents. */
export const domMeasure: LastLineMeasure = {
  rects(target) {
    const range = target.ownerDocument.createRange();
    range.selectNodeContents(target);
    // jsdom has no layout (and no `getClientRects` on ranges): nothing to read.
    if (typeof range.getClientRects !== 'function') return [];
    return Array.from(range.getClientRects());
  },
  lineBox(target) {
    // Targets have no padding (a block `<p>`, or a flex item of a parts row).
    return target.clientWidth;
  },
};

/** The attribute the CSS reads: `[data-last-line='fill']` justifies the last line. */
export const LAST_LINE_ATTRIBUTE = 'data-last-line';
/** Set by the components on every spread-justified element (a constant selector, C4). */
export const JUSTIFY_TARGET_SELECTOR = '[data-justify-target]';

/**
 * One batched pass over `targets` (architecture 4.4): write (every target
 * start-aligned), read (all measurements), write (`fill` where long enough).
 * Two forced layouts per pass, O(targets + rects). Only the constant
 * attribute and value are written.
 */
export function runLastLinePass(
  targets: readonly HTMLElement[],
  measure: LastLineMeasure = domMeasure,
): void {
  for (const target of targets) target.removeAttribute(LAST_LINE_ATTRIBUTE);
  const decisions = targets.map((target) =>
    decideLastLine(lastLineFill(measure.rects(target), measure.lineBox(target))),
  );
  for (let i = 0; i < targets.length; i++) {
    if (decisions[i] === 'fill') targets[i]!.setAttribute(LAST_LINE_ATTRIBUTE, 'fill');
  }
}

/** The pass over every target inside `root`. */
export function fitLastLines(root: ParentNode, measure: LastLineMeasure = domMeasure): void {
  runLastLinePass(Array.from(root.querySelectorAll<HTMLElement>(JUSTIFY_TARGET_SELECTOR)), measure);
}

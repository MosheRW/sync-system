import { type RefObject, useLayoutEffect, useRef } from 'react';

/** Where a block sits in the viewport. */
export interface BlockBox {
  /** The block's index in the file (`data-block-index`). */
  index: number;
  top: number;
  bottom: number;
}

export interface Anchor {
  index: number;
  top: number;
}

/**
 * The block to keep in place (#123 design 4.6, D5): the first one whose
 * bottom is below the sticky header, i.e. the top block the reader sees.
 */
export function pickAnchor(blocks: readonly BlockBox[], headerBottom: number): Anchor | null {
  const found = blocks.find((box) => box.bottom > headerBottom);
  return found ? { index: found.index, top: found.top } : null;
}

/**
 * How far to scroll so the anchor is back where it was: its new top minus
 * its old top. 0 when the anchor is gone (it was hidden itself).
 */
export function anchorDelta(before: Anchor, afterTop: number | null): number {
  return afterTop === null ? 0 : afterTop - before.top;
}

/**
 * Blocks by numeric index only (security C9): `data-block-index` read with
 * `Number()`, never a selector built from file text.
 */
function boxes(container: HTMLElement): BlockBox[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-block-index]')).flatMap(
    (element) => {
      const index = Number(element.dataset['blockIndex']);
      if (!Number.isInteger(index)) return [];
      const rect = element.getBoundingClientRect();
      return [{ index, top: rect.top, bottom: rect.bottom }];
    },
  );
}

/**
 * Manual scroll anchoring for a change of shown blocks, in every browser
 * (D5; `.page` has `overflow-anchor: none`, so the browser never corrects
 * too). Call `capture()` just before the change; after the next render with
 * a new `version`, the anchor block is scrolled back to where it was.
 */
export function useScrollAnchor(
  containerRef: RefObject<HTMLElement | null>,
  headerBottom: () => number,
  version: unknown,
): { capture: () => void } {
  const anchor = useRef<Anchor | null>(null);

  useLayoutEffect(() => {
    const before = anchor.current;
    anchor.current = null;
    const container = containerRef.current;
    if (!before || !container) return;
    const after = boxes(container).find((box) => box.index === before.index);
    const delta = anchorDelta(before, after ? after.top : null);
    if (delta !== 0) window.scrollBy(0, delta);
    // Runs after each change of shown blocks.
  }, [version, containerRef]);

  return {
    capture: () => {
      const container = containerRef.current;
      anchor.current = container ? pickAnchor(boxes(container), headerBottom()) : null;
    },
  };
}

import { type RefObject, useEffect, useLayoutEffect } from 'react';
import { fitLastLines } from './last-line.js';

/**
 * Keeps the short-last-line rule (#183 design 4.1, architecture 4.4) true for
 * the spread-justified elements inside `rootRef`:
 *
 * - after every render that changes what is shown (`key`: page, nudge,
 *   shown flags), in a layout effect, so before the browser paints;
 * - when the root's inline size really changes (a `ResizeObserver`; the
 *   callback runs before paint; same-size notifications are skipped, L2);
 * - when web fonts finish loading (line breaks change), coalesced to one
 *   pass per animation frame, which still runs before that frame's paint.
 *
 * Until a pass has run, every last line is start-aligned (no attribute), so
 * a reader never sees a line stretched and then collapsed. Alignment never
 * changes line breaks or heights, so scroll anchoring is unaffected. Off
 * (`enabled` false) for books with no spread level: nothing runs.
 */
export function useLastLineFit(
  rootRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  key: string,
): void {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (enabled && root) fitLastLines(root);
  }, [rootRef, enabled, key]);

  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return undefined;
    let disposed = false;

    let lastInline: number | null = null;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            const inline = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
            if (inline === lastInline) return;
            const first = lastInline === null;
            lastInline = inline;
            // The first notice reports the size the layout effect just measured at.
            if (!first) fitLastLines(root);
          });
    observer?.observe(root);

    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    let frame = 0;
    const onFonts = () => {
      if (disposed || frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!disposed) fitLastLines(root);
      });
    };
    fonts?.addEventListener?.('loadingdone', onFonts);
    void fonts?.ready?.then(onFonts);

    return () => {
      disposed = true;
      observer?.disconnect();
      fonts?.removeEventListener?.('loadingdone', onFonts);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [rootRef, enabled]);
}

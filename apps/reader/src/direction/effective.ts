import type { BlockDirection, ContentDocument, Direction, Page } from '../content/schema.js';
import type { DisplayOption, DisplayOptions } from '../content/schema-v2.js';
import { firstStrongDirection } from './first-strong.js';

/** The default when nothing sets a direction (Gate 1 Q9). */
export const DEFAULT_DIRECTION: Direction = 'ltr';

/** The document direction: decides page-turn mapping (AC13). */
export function documentDir(doc: Pick<ContentDocument, 'dir'>): Direction {
  return doc.dir ?? DEFAULT_DIRECTION;
}

export function pageDir(doc: Pick<ContentDocument, 'dir'>, page: Pick<Page, 'dir'>): Direction {
  return page.dir ?? documentDir(doc);
}

/** What `blockDir` reads from a block: its `dir` and its own text. */
export interface DirectionSource {
  dir?: BlockDirection;
  text?: string;
  parts?: readonly [string, string];
}

/**
 * A block's effective direction (AC10, AC11): block, else page, else
 * document, else `ltr`. `auto` takes the first strong character of the
 * block's own text (of `parts[0]` for a two-part verse, ADR 0028) and falls
 * back to the page direction when there is none.
 */
export function blockDir(
  doc: Pick<ContentDocument, 'dir'>,
  page: Pick<Page, 'dir'>,
  block: DirectionSource,
): Direction {
  if (block.dir === 'auto') {
    const text = block.text ?? block.parts?.[0] ?? '';
    return firstStrongDirection(text) ?? pageDir(doc, page);
  }
  return block.dir ?? pageDir(doc, page);
}

/**
 * A display option's effective value (ADR 0028 B1, AC7, AC8, AC10): block,
 * else page, else document, else off. `false` at a lower level switches off
 * an inherited `true`.
 */
export function effectiveOption(
  doc: DisplayOptions,
  page: DisplayOptions,
  block: DisplayOptions | undefined,
  key: DisplayOption,
): boolean {
  return block?.[key] ?? page[key] ?? doc[key] ?? false;
}

/** The language that applies to a block, if any level declares one. */
export function effectiveLang(
  doc: Pick<ContentDocument, 'lang'>,
  page?: Pick<Page, 'lang'>,
  block?: { lang?: string },
): string | undefined {
  return block?.lang ?? page?.lang ?? doc.lang;
}

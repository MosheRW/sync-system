import type { Block, BlockDirection, ContentDocument, Direction, Page } from '../content/schema.js';
import type { DisplayOption, DisplayOptions } from '../content/schema-v2.js';
import type { Layout } from '../content/schema-v3.js';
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

/** The layout when no level sets one (ADR 0036): books that do not opt in. */
export const DEFAULT_LAYOUT: Layout = 'standard';

/**
 * The `layout` a level sets, if any. Only the two constant values come out:
 * anything else (a v1/v2 level has no `layout`) reads as unset (security C4).
 */
function ownLayout(level: object): Layout | undefined {
  const value = (level as { layout?: unknown }).layout;
  return value === 'spread' ? 'spread' : value === 'standard' ? 'standard' : undefined;
}

/**
 * The document's layout (ADR 0036 B1): decides the page chrome (the header
 * banner, row g) and the reading column (row e).
 */
export function documentLayout(doc: ContentDocument): Layout {
  return ownLayout(doc) ?? DEFAULT_LAYOUT;
}

/** A page's effective layout: page, else document. Decides the gap between its blocks (row d). */
export function pageLayout(doc: ContentDocument, page: Page): Layout {
  return ownLayout(page) ?? documentLayout(doc);
}

/**
 * A block's effective layout: block, else page, else document. Decides the
 * block's text rules (rows a, b, c, f). Instructions never carry their own
 * (refused by the schema) and are never styled by it.
 */
export function blockLayout(doc: ContentDocument, page: Page, block: Block): Layout {
  return ownLayout(block) ?? pageLayout(doc, page);
}

/** True when any level of the book uses the spread layout (the last-line pass runs then). */
export function usesSpread(doc: ContentDocument): boolean {
  if (documentLayout(doc) === 'spread') return true;
  return doc.pages.some(
    (page) =>
      ownLayout(page) === 'spread' || page.blocks.some((block) => ownLayout(block) === 'spread'),
  );
}

/**
 * Whether a block's text is justified (ADR 0036 B1, ADR 0028). A standard
 * block: the `justify` option as today (closest wins, else off). A spread
 * block: on, unless the closest explicit `justify` is `false`.
 */
export function effectiveJustify(
  doc: DisplayOptions,
  page: DisplayOptions,
  block: DisplayOptions | undefined,
  layout: Layout,
): boolean {
  const explicit = block?.justify ?? page.justify ?? doc.justify;
  return layout === 'spread' ? explicit !== false : (explicit ?? false);
}

// The shared page block walk (#190 architecture 4.6, security S11). Pure
// module, also compiled for the Node server. A counted section (schema v3,
// ADR 0040) holds its own `blocks`, one level deep; every per-block check
// and lookup that must see a section's children (the inline grammar, note
// markers and numbering, the header banner's first heading) walks the page
// through this one function.

/** The block fields the walk reads. */
export interface WalkableBlock {
  readonly type?: string | undefined;
}

/**
 * Every block of a page in file order: the top-level blocks, and a
 * section's children right after the section. `path` is relative to the
 * page: `['blocks', b]`, or `['blocks', b, 'blocks', c]` for a child.
 *
 * One level only, never recursive (security S1, S9): a child's own `blocks`
 * is never read. O(blocks). The children are read only from a section whose
 * `blocks` is an array (a validated document always has one).
 */
export function forEachPageBlock<B extends WalkableBlock, C extends WalkableBlock = B>(
  page: { readonly blocks: readonly B[] },
  visit: (block: B | C, path: readonly (string | number)[], inSection: boolean) => void,
): void {
  const blocks = page.blocks;
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b]!;
    visit(block, ['blocks', b], false);
    if (block.type !== 'section') continue;
    const children: unknown = (block as { readonly blocks?: unknown }).blocks;
    if (!Array.isArray(children)) continue;
    for (let c = 0; c < children.length; c++) {
      visit(children[c] as C, ['blocks', b, 'blocks', c], true);
    }
  }
}

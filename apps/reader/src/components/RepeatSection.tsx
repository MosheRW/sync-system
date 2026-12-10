import type { ContentDocument, Page } from '../content/schema.js';
import type { ChildBlockV3, SectionBlockV3 } from '../content/schema-v3.js';
import { pageDir } from '../direction/effective.js';
import { useI18n } from '../i18n/index.js';
import { countedName } from '../repeat/name.js';
import type { RepeatView } from '../repeat/view.js';
import { ContentBlock } from './ContentBlock.js';
import type { RenderNote } from './InlineText.js';
import { RepeatCounter } from './RepeatCounter.js';
import styles from './RepeatSection.module.css';

/** The child types a section may hold (ADR 0040 B1); anything else renders nothing. */
const CHILD_TYPES: ReadonlySet<string> = new Set(['paragraph', 'heading', 'verse', 'instruction']);

export interface RepeatSectionProps {
  doc: ContentDocument;
  page: Page;
  section: SectionBlockV3;
  /** The section's top-level index: `data-block-index` (the scroll anchor) and its count key. */
  index: number | undefined;
  pageIndex: number | undefined;
  repeat: RepeatView | undefined;
  renderNote: RenderNote | undefined;
}

/**
 * A counted section (#190 design 3, 4; architecture 4.1): a named group
 * holding its children, a boundary rule in the column gutter (CSS), then a
 * footer row with one repeat counter at the inline end. The section name is
 * the computed one from the repeat table, set only as the escaped
 * `aria-label` (security S8). No file text reaches any other attribute.
 */
export function RepeatSection({
  doc,
  page,
  section,
  index,
  pageIndex,
  repeat,
  renderNote,
}: RepeatSectionProps) {
  const { t, format } = useI18n();
  const known = repeat !== undefined && pageIndex !== undefined && index !== undefined;
  const item = known ? repeat.itemAt(pageIndex, index) : undefined;
  const info = known ? repeat.countFor(pageIndex, index) : null;
  const name = item !== undefined ? countedName(item, t, format) : undefined;
  const done = info !== null && info.count >= info.total;
  const { onCount, onReset } = repeat ?? {};
  const interactive = repeat?.mode === 'interactive';
  return (
    <div
      {...(name !== undefined ? { role: 'group', 'aria-label': name } : {})}
      className={styles.section}
      // The page's direction: the rule hangs at its inline start, the
      // counter sits at its inline end (design 4.2).
      dir={pageDir(doc, page)}
      data-block-index={index}
      data-section=""
      data-done={done ? '' : undefined}
    >
      <div className={styles.sectionBody}>
        {section.blocks.map((child, c) => (
          <SectionChild key={c} doc={doc} page={page} child={child} renderNote={renderNote} />
        ))}
      </div>
      {info !== null && known && name !== undefined ? (
        <div className={styles.sectionFooter}>
          <RepeatCounter
            count={info.count}
            total={info.total}
            mode={repeat.mode}
            pending={repeat.pending}
            itemName={name}
            reserveReset
            onCount={
              interactive && onCount !== undefined ? () => onCount(pageIndex, index) : undefined
            }
            onReset={
              interactive && onReset !== undefined
                ? (badge) => onReset(pageIndex, index, badge)
                : undefined
            }
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * One child, in child mode (security S9, L2): no index, page index or
 * repeat view, so it never counts or anchors; a nested section or an
 * unknown type (only in an unvalidated document) renders nothing, so the
 * renderer never recurses.
 */
function SectionChild({
  doc,
  page,
  child,
  renderNote,
}: {
  doc: ContentDocument;
  page: Page;
  child: ChildBlockV3;
  renderNote: RenderNote | undefined;
}) {
  const type: unknown = (child as { type?: unknown }).type ?? 'paragraph';
  if (typeof type !== 'string' || !CHILD_TYPES.has(type)) return null;
  return <ContentBlock doc={doc} page={page} block={child} renderNote={renderNote} />;
}

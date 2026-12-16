import { Fragment, type ReactNode } from 'react';
import {
  AUTO_HIDE_MS,
  type ShownBanner,
  autoHides,
  bannerText,
  bannerTone,
} from '../../group/banners.js';
import type { BannerSlot as Slot } from '../../group/use-banner-slot.js';
import { useI18n } from '../../i18n/index.js';
import { PlainText } from '../PlainText.js';
import styles from './group.module.css';
import { NoticeBar } from './controls.js';

type NoteBanner = Extract<ShownBanner, { kind: 'note' }>;

/**
 * What the banner slot shows (#25 architecture 6.2 rule 5, design 2.3): the
 * ended notice wins; else the preview banner while previewing (queued
 * banners wait, their auto-hide clock doesn't run); else the current banner.
 * Banners never take focus, except the Dismiss of a notice that explains
 * why the focused part closed (design 2.5).
 */
export function BannerSlot({
  slot,
  preview = null,
  onDismissed,
  onShowNote,
}: {
  slot: Slot;
  /** The preview banner while previewing (a mode, row 2). */
  preview?: ReactNode;
  /** After Dismiss: focus goes to the article (design 6.9). */
  onDismissed: () => void;
  /** "Show" on the note banner: open the note, scroll to it, focus it (#184 D5). */
  onShowNote?: (pageIndex: number, noteIndex: number) => void;
}) {
  const { t } = useI18n();
  const banner = slot.shown;
  if (banner === null || (banner.row !== 1 && preview !== null)) return <>{preview}</>;
  const focus = 'focus' in banner && banner.focus === true;
  const note = banner.kind === 'note' ? banner : null;
  return (
    <NoticeBar
      key={banner.id}
      tone={bannerTone(banner)}
      dismissLabel={t.dismiss}
      autoFocus={focus}
      {...(autoHides(banner)
        ? { autoHideMs: AUTO_HIDE_MS, onAutoHide: () => slot.expire(banner.id) }
        : {})}
      onDismiss={() => {
        slot.dismiss(banner.id);
        onDismissed();
      }}
      {...(note !== null && onShowNote !== undefined
        ? {
            action: (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => {
                  slot.dismiss(note.id);
                  onShowNote(note.pageIndex, note.noteIndex);
                }}
              >
                {t.notesBannerShow}
              </button>
            ),
          }
        : {})}
    >
      {note !== null ? (
        <NoteText template={t[bannerText(note)]} banner={note} />
      ) : (
        t[bannerText(banner)]
      )}
    </NoticeBar>
  );
}

/** The note banner's text: the title is a content isolate in the template (design 6). */
function NoteText({ template, banner }: { template: string; banner: NoteBanner }) {
  const parts = template.split('{title}');
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <PlainText text={banner.title} dir="auto" singleLine /> : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}

import { useRef } from 'react';
import type { Direction } from '../content/schema.js';
import type { Flag } from '../content/schema-v2.js';
import type { Flags } from '../flags/use-flags.js';
import { useI18n } from '../i18n/index.js';
import { Dialog } from './Dialog.js';
import styles from './Flags.module.css';
import { PlainText } from './PlainText.js';

interface FlagSwitchProps {
  flag: Flag;
  on: boolean;
  docDir: Direction;
  docLang: string | undefined;
  onToggle: () => void;
}

/**
 * One row of the sheet (#123 design 6.2): the whole row is a switch named by
 * the flag label (content text, isolated with the document's `dir`/`lang`).
 * The state word and the track are visual only: `aria-checked` says it.
 */
function FlagSwitch({ flag, on, docDir, docLang, onToggle }: FlagSwitchProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={styles.switchRow}
      onClick={onToggle}
    >
      <span className={styles.switchLabel}>
        <PlainText
          text={flag.label}
          dir={docDir}
          {...(docLang ? { lang: docLang } : {})}
          singleLine
        />
      </span>
      <span className={styles.stateWord} aria-hidden="true">
        {on ? t.flagShown : t.flagHidden}
      </span>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
    </button>
  );
}

export interface WhatToShowSheetProps {
  flags: Flags;
  docDir: Direction;
  docLang: string | undefined;
  /** In a group: the choice isn't shared (design F4). */
  inGroup: boolean;
  onClose: () => void;
  /** Where focus goes on close when the opener is gone (the notice's button, 6.3). */
  returnFocus?: () => HTMLElement | null;
}

/**
 * The What to show sheet (#123 design 6.2): one switch per declared flag, in
 * the file's order; every toggle applies at once. Close, Esc and Done all
 * close it. One storage line always says whether choices are remembered on
 * this device (Gate 2, security L6) or can't be saved.
 */
export function WhatToShowSheet({
  flags,
  docDir,
  docLang,
  inGroup,
  onClose,
  returnFocus,
}: WhatToShowSheetProps) {
  const { t } = useI18n();
  const doneRef = useRef<HTMLButtonElement>(null);
  const anyOn = flags.on.size > 0;
  return (
    <Dialog
      variant="sheet"
      title={t.whatToShowTitle}
      closeLabel={t.close}
      onCancel={onClose}
      {...(returnFocus ? { returnFocus } : {})}
      footer={
        <>
          {anyOn ? (
            <button
              type="button"
              className={styles.hideAll}
              onClick={() => {
                flags.hideAll();
                // The button goes away with the last flag: keep focus in the sheet.
                doneRef.current?.focus();
              }}
            >
              {t.hideAll}
            </button>
          ) : null}
          <button ref={doneRef} type="button" className={styles.done} onClick={onClose}>
            {t.done}
          </button>
        </>
      }
    >
      <p className={styles.sheetText}>{t.whatToShowIntro}</p>
      {inGroup ? <p className={styles.sheetText}>{t.whatToShowGroup}</p> : null}
      <ul className={styles.switchList}>
        {flags.declared.map((flag, index) => (
          <li key={index}>
            <FlagSwitch
              flag={flag}
              on={flags.on.has(flag.id)}
              docDir={docDir}
              docLang={docLang}
              onToggle={() => flags.toggle(flag.id)}
            />
          </li>
        ))}
      </ul>
      <p className={styles.sheetText}>{flags.persistent ? t.flagsRemembered : t.flagsNotSaved}</p>
    </Dialog>
  );
}

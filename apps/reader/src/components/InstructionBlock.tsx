import type { Direction } from '../content/schema.js';
import type { InstructionBlockV2 } from '../content/schema-v2.js';
import { useI18n } from '../i18n/index.js';
import readingStyles from './ReadingScreen.module.css';
import styles from './Verses.module.css';

export interface InstructionBlockProps {
  block: InstructionBlockV2;
  dir: Direction;
  lang: string | undefined;
  index?: number | undefined;
}

/**
 * An instruction line (design 4.7, AC11): smaller, muted, a bar on the
 * inline-start side. A visually hidden prefix in the interface language
 * (its own `lang` and `dir`) tells screen-reader users it is an instruction.
 * No display option applies, whatever the page or document says.
 */
export function InstructionBlock({ block, dir, lang, index }: InstructionBlockProps) {
  const i18n = useI18n();
  return (
    <p
      className={`${readingStyles.block} ${styles.instruction}`}
      dir={dir}
      lang={lang}
      data-block-index={index}
    >
      <span className={`visually-hidden ${styles.prefix}`} lang={i18n.lang} dir={i18n.dir}>
        {`${i18n.t.instructionPrefix} `}
      </span>
      {block.text.replace(/\r\n?/g, '\n')}
    </p>
  );
}

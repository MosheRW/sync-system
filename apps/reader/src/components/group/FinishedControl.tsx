import { useI18n } from '../../i18n/index.js';
import styles from './finished.module.css';
import { Num, Template } from './Template.js';

function Check() {
  return (
    <svg className={styles.check} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface FinishedButtonProps {
  pressed: boolean;
  /** In flight: `aria-disabled`, clicks ignored, still focusable. */
  sending: boolean;
  /** Not connected: muted, unpressed, inactive. */
  offline: boolean;
  onPress: () => void;
  onFocusChange: (focused: boolean) => void;
}

/**
 * The member's "Finished" toggle (#185 design 5): a native button with a
 * constant name; `aria-pressed` carries the state, plus the fill and the
 * check icon (never colour alone).
 */
export function FinishedButton({
  pressed,
  sending,
  offline,
  onPress,
  onFocusChange,
}: FinishedButtonProps) {
  const { t, dir } = useI18n();
  const off = sending || offline;
  return (
    <button
      type="button"
      className={`${styles.button} ${offline ? styles.offline : ''}`}
      aria-pressed={offline ? false : pressed}
      aria-disabled={off ? 'true' : undefined}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      onClick={() => {
        if (!off) onPress();
      }}
    >
      <Check />
      <span dir={dir}>{t.finishedButton}</span>
    </button>
  );
}

export interface FinishedCountProps {
  finished: number;
  total: number;
  /** The second instance, in the Group sheet / panel stack. */
  inSheet?: boolean;
}

/**
 * The leader's `n/t finished` (#185 design 5): two numbers only, never
 * who. Not a live region: the single all-finished announcement is made
 * once from shared state. Screen readers get the spoken phrase.
 */
export function FinishedCount({ finished, total, inSheet = false }: FinishedCountProps) {
  const { t, dir, lang, format } = useI18n();
  const all = finished === total && total > 0;
  const number = (value: number) => (
    <bdi dir="ltr">
      <Num value={value} lang={lang} />
    </bdi>
  );
  return (
    <p
      className={`${styles.count} ${all ? styles.all : ''} ${inSheet ? styles.sheetCount : ''}`}
      dir={dir}
      data-finished-count=""
    >
      {all ? <Check /> : null}
      <span aria-hidden="true">
        <Template
          text={t.finishedCount}
          values={{ finished: number(finished), total: number(total) }}
        />
      </span>
      <span className="visually-hidden">{format(t.finishedCountSpoken, { finished, total })}</span>
    </p>
  );
}

export interface FinishedRowViewProps {
  showButton: boolean;
  showCount: boolean;
  pressed: boolean;
  sending: boolean;
  offline: boolean;
  tooFast: boolean;
  count: { readonly finished: number; readonly total: number } | null;
  onPress: () => void;
  onFocusChange: (focused: boolean) => void;
}

/** The nav bar row (#185 design 3, 4): the member's button or the leader's count. */
export function FinishedRowView(props: FinishedRowViewProps) {
  const { t, dir } = useI18n();
  const { showButton, showCount, count } = props;
  if (!showButton && !(showCount && count !== null)) return null;
  return (
    <div className={styles.row}>
      {showButton ? (
        <FinishedButton
          pressed={props.pressed}
          sending={props.sending}
          offline={props.offline}
          onPress={props.onPress}
          onFocusChange={props.onFocusChange}
        />
      ) : null}
      {!showButton && count !== null ? (
        <FinishedCount finished={count.finished} total={count.total} />
      ) : null}
      {showButton ? (
        <p role="status" className={styles.note} dir={dir}>
          {props.tooFast ? t.finishedTooFast : ''}
        </p>
      ) : null}
    </div>
  );
}

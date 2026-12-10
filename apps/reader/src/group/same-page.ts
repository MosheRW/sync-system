import type { ActionResult, JsonObject, JsonValue, Position } from '@mosherw/sync-system-react';

/**
 * `updatePosition` with #185's optional options (ADR 0039). A one-parameter
 * function is assignable to it, so this compiles against today's
 * `usePosition()` (the option is dropped at run time; a server without #185
 * has no finished flags to keep) and against #185's
 * `updatePosition(position, options?)`.
 */
type UpdateWithOptions = (
  position: JsonValue,
  options?: { keepFinished?: boolean },
) => ActionResult<void>;

/**
 * The one path for same-page leader updates (#184, ADR 0038 F1, security
 * N9): repeat counts and note open/close. `keepFinished` is set only when
 * the update is for the group's current page, so members' "finished" flags
 * survive it; page moves, `group.create`, the preview and "Bring group here"
 * never come through here (they reset the flags). The hook returns an
 * `ActionResult` and never throws (security M1).
 */
export function sendSamePage(
  position: Pick<Position, 'updatePosition'>,
  value: JsonObject,
  page: number,
  groupPage: number | null,
): ActionResult<void> {
  const update: UpdateWithOptions = position.updatePosition;
  return update(value, { keepFinished: groupPage !== null && page === groupPage });
}

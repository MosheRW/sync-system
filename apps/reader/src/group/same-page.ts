import type { ActionResult, JsonObject, Position } from '@mosherw/sync-system-react';
import { keepFinishedFor } from './position.js';

/**
 * The one path for same-page leader updates (#184, ADR 0038 F1, security
 * N9): repeat counts and note open/close. `keepFinished` (#185, ADR 0039)
 * is set only when the update is for the group's current page, so members'
 * "finished" flags survive it; page moves, `group.create`, the preview and
 * "Bring group here" never come through here (they reset the flags). The
 * hook returns an `ActionResult` and never throws (security M1).
 */
export function sendSamePage(
  position: Pick<Position, 'updatePosition'>,
  value: JsonObject,
  page: number,
  groupPage: number | null,
): ActionResult<void> {
  return position.updatePosition(value, keepFinishedFor(page, groupPage));
}

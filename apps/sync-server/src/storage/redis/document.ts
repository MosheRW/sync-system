import {
  GROUP_ID_PATTERN,
  HANDOFF_MODES,
  JOIN_METHODS,
  type JsonObject,
  type JsonValue,
  NAMESPACE_PATTERN,
} from '@mosherw/sync-system-protocol';
import { z } from 'zod';
import type { GroupRecord, StoredPosition } from '../../groups/group-store.js';
import type { DoorState } from '../../joins/door-guard.js';

/**
 * The stored group, in two keys (#35 architecture 4.1, F10): the document
 * (every record field but the position and the last activity, plus the door
 * state) and the small position key. Both are checked with zod on every
 * read (architecture 4.3, security C1): a value that fails is never treated
 * as missing, so it can never lead to a recreation over it.
 */

const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const id = z.string().min(1).max(64);
const jsonObject = z.custom<JsonObject>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
);

const rosterEntry = z.object({
  pid: id,
  name: z.string().max(256),
  generated: z.boolean(),
  guestNumber: count.optional(),
  admittedSeq: count,
  admittedAt: time,
  connected: z.boolean(),
  disconnectedAt: time.optional(),
  admittedSinceRecovery: z.boolean(),
});

const codes = z.object({
  generation: count,
  ticketGeneration: count,
  groupCode: z.string().optional(),
  doorCode: z.string().optional(),
  alphaCode: z.string().optional(),
});

const pause = z.object({
  cause: z.enum(['offline', 'inactive']),
  graceEndsAt: time.optional(),
  holdEndsAt: time.optional(),
});

const record = z.object({
  id: z.string().regex(GROUP_ID_PATTERN),
  appNamespace: z.string().regex(NAMESPACE_PATTERN),
  metadata: jsonObject,
  leaderId: id,
  participantIds: z.array(id),
  createdAt: time,
  term: time,
  recoveredAt: time.optional(),
  viceId: id.optional(),
  pause: pause.optional(),
  keepAlivePending: z.boolean(),
  displacedLeaderId: id.optional(),
  escalated: z.boolean(),
  locked: z.boolean(),
  anchorTerm: time.optional(),
  recoveryMarking: z.boolean(),
  handoff: z.enum(HANDOFF_MODES),
  leaderOnline: z.boolean(),
  blockList: z.array(id),
  joinMethods: z.array(z.enum(JOIN_METHODS)),
  codes,
  roster: z.array(rosterEntry),
  nextAdmissionSeq: count,
  nextGuestNumber: count,
  // #185: missing in values stored before the feature (default on).
  finishedEnabled: z.boolean().optional(),
});

const door = z.object({
  failures: count,
  rotations: z.array(time),
  pausedUntil: time.optional(),
});

const documentSchema = z.object({ v: z.literal(1), record, door: door.optional() });

/**
 * Most finished pids a stored position may hold (#185, security F5): the
 * largest group size any client accepts. The decoder then keeps only
 * attached members.
 */
export const MAX_STORED_FINISHED_PIDS = 10_000;

const positionSchema = z.object({
  at: time,
  // #185: missing in values stored before the feature.
  finished: z.object({ round: count, pids: z.array(id).max(MAX_STORED_FINISHED_PIDS) }).optional(),
  position: z.union([
    z.object({ has: z.literal(false) }),
    z.object({ has: z.literal(true), payload: z.unknown() }),
  ]),
});

export interface StoredGroup {
  record: GroupRecord;
  door: DoorState | undefined;
}

/** The document text of a group (record without position and last activity, plus door). */
export function encodeDocument(group: GroupRecord, doorState: DoorState | undefined): string {
  // A fixed field order, so an unchanged group encodes to the same text and
  // is not written again (F10). Opaque values keep their own order.
  const g = group;
  const fields = {
    id: g.id,
    appNamespace: g.appNamespace,
    metadata: g.metadata,
    leaderId: g.leaderId,
    participantIds: g.participantIds,
    createdAt: g.createdAt,
    term: g.term,
    recoveredAt: g.recoveredAt,
    viceId: g.viceId,
    pause:
      g.pause === undefined
        ? undefined
        : {
            cause: g.pause.cause,
            graceEndsAt: g.pause.graceEndsAt,
            holdEndsAt: g.pause.holdEndsAt,
          },
    keepAlivePending: g.keepAlivePending,
    displacedLeaderId: g.displacedLeaderId,
    escalated: g.escalated,
    locked: g.locked,
    anchorTerm: g.anchorTerm,
    recoveryMarking: g.recoveryMarking,
    handoff: g.handoff,
    leaderOnline: g.leaderOnline,
    blockList: g.blockList,
    joinMethods: g.joinMethods,
    codes: {
      generation: g.codes.generation,
      ticketGeneration: g.codes.ticketGeneration,
      groupCode: g.codes.groupCode,
      doorCode: g.codes.doorCode,
      alphaCode: g.codes.alphaCode,
    },
    roster: g.roster.map((e) => ({
      pid: e.pid,
      name: e.name,
      generated: e.generated,
      guestNumber: e.guestNumber,
      admittedSeq: e.admittedSeq,
      admittedAt: e.admittedAt,
      connected: e.connected,
      disconnectedAt: e.disconnectedAt,
      admittedSinceRecovery: e.admittedSinceRecovery,
    })),
    nextAdmissionSeq: g.nextAdmissionSeq,
    nextGuestNumber: g.nextGuestNumber,
    // #185: only the switch lives in the document, so a press never rewrites it.
    finishedEnabled: g.finished.enabled,
  };
  const door =
    doorState === undefined
      ? undefined
      : {
          failures: doorState.failures,
          rotations: doorState.rotations,
          pausedUntil: doorState.pausedUntil,
        };
  return JSON.stringify({ v: 1, record: fields, door });
}

/**
 * The position key text: the position, the leader's last activity and the
 * finished round and flags (#185: a press rewrites only this key).
 */
export function encodePosition(group: GroupRecord): string {
  return JSON.stringify({
    at: group.lastActivityAt,
    position: group.position,
    finished: { round: group.finished.round, pids: group.finished.pids },
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The group from its two stored texts, or `invalid` (wrong shape, wrong
 * group, unparsable, or only one of the two keys present).
 */
export function decodeGroup(
  namespace: string,
  groupId: string,
  documentText: string,
  positionText: string | undefined,
): StoredGroup | 'invalid' {
  if (positionText === undefined) return 'invalid';
  const doc = documentSchema.safeParse(parseJson(documentText));
  const pos = positionSchema.safeParse(parseJson(positionText));
  if (!doc.success || !pos.success) return 'invalid';
  const { finishedEnabled, ...fields } = doc.data.record;
  if (fields.id !== groupId || fields.appNamespace !== namespace) return 'invalid';
  const position: StoredPosition = pos.data.position.has
    ? { has: true, payload: pos.data.position.payload as JsonValue }
    : { has: false };
  const group: GroupRecord = {
    ...fields,
    position,
    lastActivityAt: pos.data.at,
    recoveredAt: fields.recoveredAt,
    viceId: fields.viceId,
    pause: fields.pause,
    displacedLeaderId: fields.displacedLeaderId,
    anchorTerm: fields.anchorTerm,
    roster: fields.roster,
    finished: {
      enabled: finishedEnabled ?? true,
      round: pos.data.finished?.round ?? 0,
      pids: [],
    },
  };
  // #185 (security C8): only attached members, sorted, no duplicates.
  const members = new Set(group.participantIds.filter((p) => p !== group.leaderId));
  group.finished = {
    ...group.finished,
    pids: [...new Set(pos.data.finished?.pids ?? [])].filter((p) => members.has(p)).sort(),
  };
  return { record: group, door: doc.data.door };
}

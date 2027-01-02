/** 换装草稿：临时 KV 里的共享缓存；不进快照与恢复，放弃、确认或闲置即清。 */

import { randomUUID } from "node:crypto";
import type { Database } from "../db/pool";
import {
  assertWearAllowed,
  diffEquipmentChanges,
  resolveEquipChangesFrom,
  resolveUnequipChangesFrom,
  type WearItem,
} from "../game/actions/actor/wear";
import { findActorByRef } from "../game/actor-state/locate";
import { appearanceKey, styleHashOf } from "../game/agents/appearance/key";
import {
  buildAppearanceFormula,
  SUBMIT_APPEARANCE_TOOL_FINGERPRINT,
} from "../game/agents/appearance/prompt";
import { buildAppearanceStylePrompt } from "../game/agents/appearance/style";
import { type ViewerAction, viewerActionsFor } from "../game/client-view/actions";
import { actorSheetOf } from "../game/client-view/actor";
import type { ViewerItem, ViewerSlot, ViewerStat } from "../game/client-view/types";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import type { ActorState } from "../game/kernel/actor-state";
import type { GameStateSlice } from "../game/kernel/game-state";
import type { EquipmentSlots } from "../game/kernel/item-kinds";
import { isAlive } from "../game/lookup";
import { isPlayerControlled } from "../game/persistence/actor-controls";
import { findAppearanceByKey } from "../game/persistence/appearances";
import {
  type PlayerTurnRequest,
  type PlayerWearActionRequest,
  playerTurnSchema,
} from "../game/player/request";
import { wearActionOf } from "../game/player/turn";
import type { JobSnapshot } from "../jobs/types";
import {
  deleteTempKv,
  readTempKv,
  sweepExpiredTempKv,
  type TempKvExecutor,
  trimTempKvPrefix,
  writeTempKv,
} from "../temp-kv/store";
import { enqueuePlayerTurn } from "./turn-jobs";

/** 闲置回收阈值。 */
const DRAFT_TTL_MS = 30 * 60 * 1000;
/** 草稿条目上限；超出时丢最早用过的。 */
const MAX_DRAFTS = 256;
const DRAFT_KEY_PREFIX = "wear-draft:";

type DraftRecord = {
  id: string;
  gameId: string;
  actorId: string;
  /** 目标穿戴索引。 */
  equipment: EquipmentSlots;
};

function draftKey(draftId: string): string {
  return `${DRAFT_KEY_PREFIX}${draftId}`;
}

/** 草稿预览：与真实视图同一套读法，穿戴换成草稿目标。 */
export type WearDraftPreview = {
  changed: boolean;
  items: ViewerItem[];
  equipmentSlots: ViewerSlot[];
  stats: ViewerStat[];
  finals: ViewerStat[];
  actions: ViewerAction[];
  /** 命中历史快照时的文本；没命中为 null。 */
  appearance: string | null;
};

export type WearDraftView = {
  draftId: string;
  preview: WearDraftPreview;
};

/** 确认时同车的回合内容；换装动作由服务器按净差量生成。 */
export type WearDraftConfirmTurn = {
  actions?: PlayerTurnRequest["actions"];
};

function withDraftEquipment(actor: ActorState, equipment: EquipmentSlots): ActorState {
  return { ...actor, equipment };
}

/** 按现有外观 key 只读命中已有快照；不写行、不调模型。 */
async function cachedAppearancePreview(
  db: Database,
  state: GameStateSlice,
  actor: ActorState,
): Promise<string | null> {
  const stylePack = buildAppearanceStylePrompt(state.world);
  const formula = buildAppearanceFormula(actor, { kind: "statusEffects" });
  const key = appearanceKey({
    rendererId: `llm:${SUBMIT_APPEARANCE_TOOL_FINGERPRINT}`,
    styleHash: styleHashOf(stylePack),
    inputMessage: formula.task,
  });
  const row = await findAppearanceByKey(db, actor.signature.id, key);
  return row?.text ?? null;
}

function buildPreview(
  db: Database,
  state: GameStateSlice,
  actor: ActorState,
  targetEquipment: EquipmentSlots,
): Promise<WearDraftPreview> {
  const draftActor = withDraftEquipment(actor, targetEquipment);
  const sheet = actorSheetOf(draftActor, state.world.gameplayRules);
  const actions = viewerActionsFor(state, draftActor);
  const changed =
    diffEquipmentChanges(actor.equipment, targetEquipment, draftActor.items).changes.length > 0;
  return cachedAppearancePreview(db, state, draftActor).then((appearance) => ({
    changed,
    items: sheet.items,
    equipmentSlots: sheet.equipmentSlots,
    stats: sheet.stats,
    finals: sheet.finals,
    actions,
    appearance,
  }));
}

type LoadedActor = {
  state: GameStateSlice;
  actor: ActorState;
};

async function loadPlayerActor(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<LoadedActor> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const actor = findActorByRef(state, actorRef);
  if (!isAlive(actor)) {
    throw new GameError("invalid_action", `actor 已死亡: ${actor.name}`);
  }
  if (!(await isPlayerControlled(db, state.game.id, actor.id))) {
    throw new GameError("invalid_action", `actor 没有玩家端绑定: ${actor.name}`);
  }
  return { state, actor };
}

async function requireDraftIn(
  executor: TempKvExecutor,
  draftId: string,
  loaded: LoadedActor,
  options: { now?: Date; forUpdate?: boolean } = {},
): Promise<DraftRecord> {
  const entry = await readTempKv<DraftRecord>(executor, draftKey(draftId), options);
  if (entry === null) {
    throw new GameError("not_found", "换装草稿不存在或已过期");
  }
  const draft = entry.value;
  if (
    draft.id !== draftId ||
    draft.gameId !== loaded.state.game.id ||
    draft.actorId !== loaded.actor.id
  ) {
    throw new GameError("not_found", "换装草稿不存在或已过期");
  }
  return draft;
}

async function requireDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
): Promise<{ draft: DraftRecord; state: GameStateSlice; actor: ActorState }> {
  const loaded = await loadPlayerActor(db, gameRef, actorRef);
  const now = new Date();
  const draft = await requireDraftIn(db, draftId, loaded, { now });
  await writeTempKv(db, draftKey(draftId), draft, DRAFT_TTL_MS, { now });
  return { draft, ...loaded };
}

function computeWearEdit(
  draft: DraftRecord,
  actor: ActorState,
  action: PlayerWearActionRequest,
): EquipmentSlots {
  assertWearAllowed(action.kind, actor.actions, actor.name);
  const resolved = wearActionOf(action, actor);
  if (resolved.kind === "equip") {
    return resolveEquipChangesFrom(draft.equipment, actor.items, resolved.itemSeqs).equipment;
  }
  return resolveUnequipChangesFrom(draft.equipment, actor.items, actor.name, {
    ...(resolved.slots === undefined ? {} : { slots: resolved.slots }),
    ...(resolved.itemSeqs === undefined ? {} : { itemSeqs: resolved.itemSeqs }),
  }).equipment;
}

/** 新建草稿；带 `action` 时落下第一条命令。 */
export async function createWearDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  action?: PlayerWearActionRequest,
): Promise<WearDraftView> {
  const { state, actor } = await loadPlayerActor(db, gameRef, actorRef);
  const now = new Date();
  await sweepExpiredTempKv(db, { now });
  const record: DraftRecord = {
    id: randomUUID(),
    gameId: state.game.id,
    actorId: actor.id,
    equipment: { ...actor.equipment },
  };
  if (action !== undefined) {
    record.equipment = computeWearEdit(record, actor, action);
  }
  await writeTempKv(db, draftKey(record.id), record, DRAFT_TTL_MS, { now });
  await trimTempKvPrefix(db, DRAFT_KEY_PREFIX, MAX_DRAFTS);
  return { draftId: record.id, preview: await buildPreview(db, state, actor, record.equipment) };
}

/** 失败不改变草稿。 */
export async function editWearDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
  action: PlayerWearActionRequest,
): Promise<WearDraftView> {
  const loaded = await loadPlayerActor(db, gameRef, actorRef);
  const now = new Date();
  const next = await db.transaction(async (tx) => {
    const draft = await requireDraftIn(tx, draftId, loaded, { now, forUpdate: true });
    const equipment = computeWearEdit(draft, loaded.actor, action);
    const updated: DraftRecord = { ...draft, equipment };
    await writeTempKv(tx, draftKey(draftId), updated, DRAFT_TTL_MS, { now });
    return updated;
  });
  return {
    draftId: next.id,
    preview: await buildPreview(db, loaded.state, loaded.actor, next.equipment),
  };
}

/** 直接清掉草稿。 */
export async function abandonWearDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
): Promise<void> {
  const loaded = await loadPlayerActor(db, gameRef, actorRef);
  const now = new Date();
  await db.transaction(async (tx) => {
    await requireDraftIn(tx, draftId, loaded, { now, forUpdate: true });
    await deleteTempKv(tx, draftKey(draftId));
  });
}

/** 净差量 → 一批穿上 + 一批脱下。 */
function wearActionRequests(
  current: EquipmentSlots,
  target: EquipmentSlots,
  items: readonly WearItem[],
): PlayerWearActionRequest[] {
  const outcome = diffEquipmentChanges(current, target, items);
  const equips = outcome.changes.flatMap((change) =>
    change.kind === "equip" ? [change.item.seq] : [],
  );
  const unequips = outcome.changes.flatMap((change) =>
    change.kind === "unequip" ? [change.itemSeq] : [],
  );
  const actions: PlayerWearActionRequest[] = [];
  if (equips.length > 0) {
    actions.push({ kind: "equip", item: equips });
  }
  if (unequips.length > 0) {
    actions.push({ kind: "unequip", item: unequips });
  }
  return actions;
}

/** 净差量并入玩家回合并校验。 */
function mergedWearTurn(
  actor: ActorState,
  draft: DraftRecord,
  turn: WearDraftConfirmTurn,
): PlayerTurnRequest {
  const wear = wearActionRequests(actor.equipment, draft.equipment, actor.items);
  if (wear.length === 0 && turn.actions === undefined) {
    throw new GameError("invalid_action", "草稿没有改动，也没有别的行动");
  }
  const merged =
    wear.length === 0 && turn.actions === undefined
      ? {}
      : { actions: [...wear, ...(turn.actions ?? [])] };
  const parsed = playerTurnSchema.safeParse(merged);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new GameError("invalid_action", issue?.message ?? "换装回合不成立");
  }
  return parsed.data;
}

/** 只拼出回合，不落账、不入队；换装动作排在回合内容最前面。 */
export async function wearDraftTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
  turn: WearDraftConfirmTurn,
): Promise<PlayerTurnRequest> {
  const { draft, actor } = await requireDraft(db, gameRef, actorRef, draftId);
  return mergedWearTurn(actor, draft, turn);
}

/** 入队后清掉草稿；入队失败保留草稿。 */
export async function confirmWearDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
  turn: WearDraftConfirmTurn,
  expectedVersion?: number,
): Promise<JobSnapshot> {
  const { draft, actor } = await requireDraft(db, gameRef, actorRef, draftId);
  const parsed = mergedWearTurn(actor, draft, turn);
  const job = await enqueuePlayerTurn(db, gameRef, {
    actor: actor.name,
    turn: parsed,
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
  });
  await deleteTempKv(db, draftKey(draftId));
  return job;
}

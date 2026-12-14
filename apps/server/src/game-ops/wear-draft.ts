/**
 * 玩家换装的服务器草稿：进程内临时缓存，不入库、不进快照；放弃、确认或闲置即清。
 * 确认时把草稿与真实穿戴的净差量并入普通玩家回合。只在单进程内成立（同 `ADVANCING`）。
 */

import { randomUUID } from "node:crypto";
import type { Database } from "../db/pool";
import {
  type ActorState,
  actorSheetOf,
  appearanceKey,
  buildAppearanceFormula,
  buildAppearanceStylePrompt,
  type EquipmentSlots,
  findActorByRef,
  GameError,
  type GameStateSlice,
  getGameStateSlice,
  isAlive,
  isPlayerControlled,
  type PlayerTurnRequest,
  type PlayerWearActionRequest,
  playerTurnSchema,
  SUBMIT_APPEARANCE_TOOL_FINGERPRINT,
  styleHashOf,
  type ViewerAction,
  type ViewerItem,
  type ViewerSlot,
  type ViewerStat,
  viewerActionsFor,
  wearActionOf,
} from "../game";
import {
  diffEquipmentChanges,
  itemsByNameOf,
  resolveEquipChangesFrom,
  resolveUnequipChangesFrom,
  type WearItem,
} from "../game/actions/wear";
import { findAppearanceByKey } from "../game/persistence/appearances";
import type { JobSnapshot } from "../jobs";
import { enqueuePlayerTurn } from "./turn-jobs";

/** 闲置回收阈值。 */
const DRAFT_TTL_MS = 30 * 60 * 1000;
/** 进程内草稿上限；超出时丢最早用过的。 */
const MAX_DRAFTS = 256;

type DraftRecord = {
  id: string;
  gameId: string;
  actorId: string;
  /** 目标穿戴索引。 */
  equipment: EquipmentSlots;
  lastUsedAt: number;
};

const DRAFTS = new Map<string, DraftRecord>();

function sweep(now: number): void {
  for (const [id, draft] of DRAFTS) {
    if (now - draft.lastUsedAt > DRAFT_TTL_MS) {
      DRAFTS.delete(id);
    }
  }
  if (DRAFTS.size <= MAX_DRAFTS) {
    return;
  }
  const oldest = [...DRAFTS.values()].sort((left, right) => left.lastUsedAt - right.lastUsedAt);
  for (const draft of oldest.slice(0, DRAFTS.size - MAX_DRAFTS)) {
    DRAFTS.delete(draft.id);
  }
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
  identities?: PlayerTurnRequest["identities"];
  routes?: PlayerTurnRequest["routes"];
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
  const formula = buildAppearanceFormula(actor, { kind: "effects" });
  const key = appearanceKey({
    rendererId: `llm:${SUBMIT_APPEARANCE_TOOL_FINGERPRINT}`,
    styleHash: styleHashOf(stylePack),
    inputMessage: formula.task,
  });
  const row = await findAppearanceByKey(db, actor.signature.id, key);
  return row?.text ?? null;
}

function itemsOfActor(actor: ActorState): Map<string, WearItem> {
  return itemsByNameOf(actor.items);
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
  const items = itemsByNameOf(draftActor.items);
  const changed = diffEquipmentChanges(actor.equipment, targetEquipment, items).changes.length > 0;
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

async function requireDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
): Promise<{ draft: DraftRecord; state: GameStateSlice; actor: ActorState }> {
  const loaded = await loadPlayerActor(db, gameRef, actorRef);
  const draft = DRAFTS.get(draftId);
  if (
    draft === undefined ||
    draft.gameId !== loaded.state.game.id ||
    draft.actorId !== loaded.actor.id
  ) {
    throw new GameError("not_found", "换装草稿不存在或已过期");
  }
  draft.lastUsedAt = Date.now();
  return { draft, ...loaded };
}

function applyWearEdit(
  draft: DraftRecord,
  actor: ActorState,
  action: PlayerWearActionRequest,
): EquipmentSlots {
  const items = itemsOfActor(actor);
  const resolved = wearActionOf(action);
  if (!(actor.actions as readonly string[]).includes(resolved.kind)) {
    const reason =
      resolved.kind === "equip"
        ? `${actor.name}不会装备：equip 是固有动作，需要在角色内容里声明`
        : `${actor.name}不会卸装：unequip 是固有动作，需要在角色内容里声明`;
    throw new GameError("invalid_action", reason);
  }
  if (resolved.kind === "equip") {
    return resolveEquipChangesFrom(draft.equipment, items, resolved.itemNames).equipment;
  }
  return resolveUnequipChangesFrom(draft.equipment, items, actor.name, {
    ...(resolved.slots === undefined ? {} : { slots: resolved.slots }),
    ...(resolved.itemNames === undefined ? {} : { itemNames: resolved.itemNames }),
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
  const now = Date.now();
  sweep(now);
  const record: DraftRecord = {
    id: randomUUID(),
    gameId: state.game.id,
    actorId: actor.id,
    equipment: { ...actor.equipment },
    lastUsedAt: now,
  };
  if (action !== undefined) {
    record.equipment = applyWearEdit(record, actor, action);
  }
  DRAFTS.set(record.id, record);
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
  const { draft, state, actor } = await requireDraft(db, gameRef, actorRef, draftId);
  const next = applyWearEdit(draft, actor, action);
  draft.equipment = next;
  return { draftId: draft.id, preview: await buildPreview(db, state, actor, next) };
}

/** 直接清掉草稿。 */
export async function abandonWearDraft(
  db: Database,
  gameRef: string,
  actorRef: string,
  draftId: string,
): Promise<void> {
  await requireDraft(db, gameRef, actorRef, draftId);
  DRAFTS.delete(draftId);
}

/** 净差量 → 一批穿上 + 一批脱下。 */
function wearActionRequests(
  current: EquipmentSlots,
  target: EquipmentSlots,
  items: Map<string, WearItem>,
): PlayerWearActionRequest[] {
  const outcome = diffEquipmentChanges(current, target, items);
  const equips = outcome.changes.flatMap((change) =>
    change.kind === "equip" ? [change.item.name] : [],
  );
  const unequips = outcome.changes.flatMap((change) =>
    change.kind === "unequip" ? [change.itemName] : [],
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

/** 净差量并入普通玩家回合并校验。 */
function mergedWearTurn(
  actor: ActorState,
  draft: DraftRecord,
  turn: WearDraftConfirmTurn,
): PlayerTurnRequest {
  const wear = wearActionRequests(actor.equipment, draft.equipment, itemsOfActor(actor));
  if (
    wear.length === 0 &&
    turn.actions === undefined &&
    turn.identities === undefined &&
    turn.routes === undefined
  ) {
    throw new GameError("invalid_action", "草稿没有改动，也没有别的行动");
  }
  const merged = {
    ...(wear.length === 0 && turn.actions === undefined
      ? {}
      : { actions: [...wear, ...(turn.actions ?? [])] }),
    ...(turn.identities === undefined ? {} : { identities: turn.identities }),
    ...(turn.routes === undefined ? {} : { routes: turn.routes }),
  };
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
  DRAFTS.delete(draftId);
  return job;
}

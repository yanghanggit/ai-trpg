import { and, asc, eq, isNull } from "drizzle-orm";
import {
  actorItems,
  actorSignatures,
  actors,
  appearances,
  droppedItems,
  stages,
  worlds,
} from "../db/schema";
import { carriedActionsForKind, HELD_ACTION_KINDS, isSlotActionKind } from "./actions";
import { GameError } from "./errors";
import type { HeldActionKind, SlotActionKind } from "./kernel/actor-action";
import { type AddressLookup, makeAddressLookup, withSelf } from "./kernel/addressing/projection";
import { type SignatureSeq, type StageSeq, signatureSeqOf } from "./kernel/addressing/refs";
import { hasAffixesFor } from "./kernel/affixes";
import { EQUIPMENT_SLOTS } from "./kernel/item-kinds";

import { isPassageOpen } from "./persistence/edges";
import {
  loadActorItemById,
  loadActorItemByKey,
  loadActorItemBySeq,
  loadStageItemById,
  loadStageItemByKey,
  loadStageItemBySeq,
  loadStageItemOnStageBySeq,
  loadStageSceneryBySeq,
} from "./persistence/items";
import type {
  ActorRow,
  DroppedItemRow,
  Executor,
  ItemRow,
  StageItemRow,
  StageRow,
  WorldRow,
} from "./persistence/rows";
import { signatureNamesFor } from "./persistence/signature-names";
import {
  loadStageInWorldById,
  loadStageInWorldByKey,
  loadStageInWorldByName,
  loadStageInWorldBySeq,
} from "./persistence/stages";
import type { Wearer } from "./values/effective";

/**
 * 玩法侧带策略的只读查询：解析动作与守卫要回答「谁看得见、身上有什么、能不能到哪里」。
 *
 * 全部只读——写原语在 `persistence/`。共用的行级完整性规则（例如按真名定位 actor）
 * 跟着表走、在 `persistence/` 的 `resolve*`；这里只放动作语义需要的解析与判定。
 */

export type SignatureRow = typeof actorSignatures.$inferSelect;
export type AppearanceRow = typeof appearances.$inferSelect;
export type ActorViewRow = { actor: ActorRow; signature: SignatureRow; appearance: AppearanceRow };

/** 连接当前外观行：每个签名至多一条 `superseded_at is null` 的记录。 */
function currentAppearance(signatureIdColumn: typeof actorSignatures.id) {
  return and(eq(appearances.signatureId, signatureIdColumn), isNull(appearances.supersededAt));
}

/** 当前签名的读取条件：同一 actor 至多一条未结束的签名。 */
function currentSignature(actorIdColumn: typeof actors.id) {
  return and(eq(actorSignatures.actorId, actorIdColumn), isNull(actorSignatures.endedAt));
}

/** 本舞台全部角色及其当前签名。 */
export async function listStageActorViews(
  executor: Executor,
  stageId: string,
): Promise<ActorViewRow[]> {
  return executor
    .select({ actor: actors, signature: actorSignatures, appearance: appearances })
    .from(actors)
    .innerJoin(actorSignatures, currentSignature(actors.id))
    .innerJoin(appearances, currentAppearance(actorSignatures.id))
    .where(eq(actors.stageId, stageId))
    .orderBy(actors.seq);
}

/** 在 world 内按签名序号定位角色；只用于名字补记。 */
export async function resolveSignatureBySeqInWorld(
  executor: Executor,
  worldId: string,
  seq: SignatureSeq,
): Promise<ActorViewRow | undefined> {
  const rows = await executor
    .select({ actor: actors, signature: actorSignatures, appearance: appearances })
    .from(actorSignatures)
    .innerJoin(actors, eq(actorSignatures.actorId, actors.id))
    .innerJoin(stages, eq(actors.stageId, stages.id))
    .innerJoin(worlds, eq(stages.worldId, worlds.id))
    .innerJoin(appearances, currentAppearance(actorSignatures.id))
    .where(
      and(eq(worlds.id, worldId), eq(actorSignatures.seq, seq), isNull(actorSignatures.endedAt)),
    )
    .limit(2);
  return rows.length === 1 ? rows[0] : undefined;
}

/** 本 world 内全部 actor 的 id 与名字；用于 god-view 查询与提示词。 */
export async function listActorNamesInWorld(
  executor: Executor,
  worldId: string,
): Promise<{ id: string; name: string; stageId: string }[]> {
  return executor
    .select({ id: actors.id, name: actors.name, stageId: actors.stageId })
    .from(actors)
    .innerJoin(stages, eq(actors.stageId, stages.id))
    .where(eq(stages.worldId, worldId));
}

/** 在当前舞台按签名序号定位签名。 */
export async function resolveSignatureInStage(
  executor: Executor,
  stageId: string,
  seq: SignatureSeq,
): Promise<ActorViewRow | undefined> {
  const views = await listStageActorViews(executor, stageId);
  const matches = views.filter((view) => view.signature.seq === seq);
  return matches.length === 1 ? matches[0] : undefined;
}

/** 某舞台对观察者的视图、名字表与称呼投影。 */
export type StageVisibility = {
  views: ActorViewRow[];
  names: Map<string, string>;
  address: AddressLookup;
};

function buildAddressLookup(
  views: readonly ActorViewRow[],
  names: ReadonlyMap<string, string>,
  observerId: string,
): AddressLookup {
  const self = views.find((view) => view.actor.id === observerId);
  const perceived = views.filter((view) => view.actor.id === observerId || !view.actor.concealed);
  const base = makeAddressLookup(
    names,
    new Map(
      perceived.map(({ actor, signature, appearance }) => [
        actor.id,
        {
          signatureId: signature.id,
          signatureSeq: signatureSeqOf(signature.seq),
          appearance: appearance.text,
        },
      ]),
    ),
    self ? [self.actor.name] : [],
  );
  return self
    ? withSelf(base, {
        id: self.actor.id,
        name: self.actor.name,
        signatureSeq: signatureSeqOf(self.signature.seq),
        appearance: self.appearance.text,
      })
    : base;
}

/** 一次取齐某舞台的可见性数据；反复使用时由调用方缓存。 */
export async function loadStageVisibility(
  executor: Executor,
  gameId: string,
  observerId: string,
  stageId: string,
): Promise<StageVisibility> {
  const views = await listStageActorViews(executor, stageId);
  const names = await signatureNamesFor(executor, gameId, observerId);
  return { views, names, address: buildAddressLookup(views, names, observerId) };
}

/** 某观察者在当前舞台的引用表；自己固定解析为自身真名。 */
export async function stageAddressLookup(
  executor: Executor,
  gameId: string,
  observerId: string,
  stageId: string,
): Promise<AddressLookup> {
  return (await loadStageVisibility(executor, gameId, observerId, stageId)).address;
}

/** 按签名序号解析可见角色；隐匿者只有自己可见。 */
export function resolveVisibleActorIn(
  input: { observerId: string; stageId: string; signatureSeq: SignatureSeq },
  visibility: Pick<StageVisibility, "views">,
): ActorRow {
  const matches = visibility.views.filter((view) => view.signature.seq === input.signatureSeq);
  const view = matches.length === 1 ? matches[0] : undefined;
  if (!view || (view.actor.concealed && view.actor.id !== input.observerId)) {
    throw new GameError("invalid_action", `当前舞台内找不到这个目标序号: ${input.signatureSeq}`);
  }
  return view.actor;
}

/** 按当前舞台的签名序号解析可见角色。 */
export async function resolveVisibleActor(
  executor: Executor,
  input: {
    gameId: string;
    observerId: string;
    stageId: string;
    signatureSeq: SignatureSeq;
  },
): Promise<ActorRow> {
  const views = await listStageActorViews(executor, input.stageId);
  return resolveVisibleActorIn(input, { views });
}

/** 本舞台角色的 id 与名字；文本脱敏只需要这两项。 */
export async function listStageActorRefs(
  executor: Executor,
  stageId: string,
): Promise<{ id: string; name: string }[]> {
  return executor
    .select({ id: actors.id, name: actors.name })
    .from(actors)
    .where(eq(actors.stageId, stageId))
    .orderBy(actors.seq);
}

/**
 * 生命只用来判断「能不能自主行动」与展示，**不**用来限制目标：
 * 尸体可以被攻击、给予、使用、偷窃，这是给复活类玩法留的口子。
 */
export function isAlive(target: { hp: number }): boolean {
  return target.hp > 0;
}

export function assertNotSelf(target: ActorRow, actorId: string): void {
  if (target.id === actorId) {
    throw new GameError("invalid_action", "目标不能是自己");
  }
}

/** 按槽位索引解析出穿戴中的道具行；指向不存在道具的悬空索引直接跳过。 */
export async function resolveEquippedItems(
  executor: Executor,
  actor: ActorRow,
): Promise<ItemRow[]> {
  const bySeq = new Map((await listActorItems(executor, actor.id)).map((row) => [row.seq, row]));
  return EQUIPMENT_SLOTS.flatMap((slot) => {
    const seq = actor.equipment[slot];
    const item = seq === undefined ? undefined : bySeq.get(seq);
    return item ? [item] : [];
  });
}

/** 结算期的动作来源：从行重算，与 `item-state` 的派生同构。 */
export async function resolveActionSources(
  executor: Executor,
  actor: ActorRow,
): Promise<{ slot: SlotActionKind[]; held: HeldActionKind[] }> {
  const rows = await listActorItems(executor, actor.id);
  const bySeq = new Map(rows.map((row) => [row.seq, row] as const));
  const slot: SlotActionKind[] = EQUIPMENT_SLOTS.flatMap((equippedSlot) => {
    const seq = actor.equipment[equippedSlot];
    const row = seq === undefined ? undefined : bySeq.get(seq);
    if (!row) {
      return [];
    }
    // 与 `carriedActions` 同口径：动作还要在该大类可授予的范围内。
    const grantable = carriedActionsForKind(row.kind);
    return row.actions.filter(
      (kind): kind is SlotActionKind => isSlotActionKind(kind) && grantable.includes(kind),
    );
  });
  const held: HeldActionKind[] = HELD_ACTION_KINDS.filter((kind) =>
    rows.some((row) => hasAffixesFor(row, kind)),
  );
  return { slot, held };
}

/**
 * 现值计算的输入：本体属性、穿戴槽与在穿的道具行。
 *
 * 怎么分「源属性」与「终值」归玩法层（`values/effective.ts`）；这里只负责把行取齐，
 * 面板与结算因此永远读同一份来源。
 */
export async function wearerView(executor: Executor, actor: ActorRow): Promise<Wearer> {
  return {
    stats: actor.stats,
    equipment: actor.equipment,
    items: await resolveEquippedItems(executor, actor),
    statusEffects: actor.statusEffects,
  };
}

function requireActorItem(item: ItemRow | undefined, ref: string): ItemRow {
  if (!item) {
    throw new GameError("invalid_action", `actor 没有这件道具: ${ref}`);
  }
  return item;
}

/** 按稳定 id 取 actor 名下的一件道具。 */
export async function resolveActorItemById(
  executor: Executor,
  actorId: string,
  itemId: string,
): Promise<ItemRow> {
  return requireActorItem(await loadActorItemById(executor, actorId, itemId), itemId);
}

/** 按内容 key 取 actor 名下的一件道具。 */
export async function resolveActorItemByKey(
  executor: Executor,
  actorId: string,
  key: string,
): Promise<ItemRow> {
  return requireActorItem(await loadActorItemByKey(executor, actorId, key), key);
}

/** 按道具实体序号取 actor 名下的一件道具。 */
export async function resolveActorItemBySeq(
  executor: Executor,
  actorId: string,
  seq: number,
): Promise<ItemRow> {
  return requireActorItem(await loadActorItemBySeq(executor, actorId, seq), String(seq));
}

/** 某个角色名下的全部道具；按序号稳定排序。 */
export async function listActorItems(executor: Executor, actorId: string): Promise<ItemRow[]> {
  return executor
    .select()
    .from(actorItems)
    .where(eq(actorItems.actorId, actorId))
    .orderBy(asc(actorItems.seq));
}

/** 某个角色尸体的全部掉落道具；按序号稳定排序。 */
export async function listDroppedItems(
  executor: Executor,
  actorId: string,
): Promise<DroppedItemRow[]> {
  return executor
    .select()
    .from(droppedItems)
    .where(eq(droppedItems.actorId, actorId))
    .orderBy(asc(droppedItems.seq));
}

function requireStageItem(
  item: StageItemRow | undefined,
  zone: { key: string; name: string },
  ref: string,
): StageItemRow {
  if (!item) {
    throw new GameError("invalid_action", `「${zone.name}」上没有「${ref}」。`);
  }
  return item;
}

/** 按稳定 id 取区域上的一件舞台道具。 */
export async function resolveStageItemById(
  executor: Executor,
  stageId: string,
  zone: { key: string; name: string },
  itemId: string,
): Promise<StageItemRow> {
  return requireStageItem(
    await loadStageItemById(executor, stageId, zone.key, itemId),
    zone,
    itemId,
  );
}

/** 按内容 key 取区域上的一件舞台道具。 */
export async function resolveStageItemByKey(
  executor: Executor,
  stageId: string,
  zone: { key: string; name: string },
  key: string,
): Promise<StageItemRow> {
  return requireStageItem(await loadStageItemByKey(executor, stageId, zone.key, key), zone, key);
}

/** 按道具实体序号取区域上的一件舞台道具。 */
export async function resolveStageItemBySeq(
  executor: Executor,
  stageId: string,
  zone: { key: string; name: string },
  seq: number,
): Promise<StageItemRow> {
  const item = await requireStageItem(
    await loadStageItemBySeq(executor, stageId, zone.key, seq),
    zone,
    String(seq),
  );
  if (item.kind === "scenery") {
    throw new GameError("invalid_action", `布景道具不能拾取: ${item.name}`);
  }
  return item;
}

/** 按道具实体序号取当前舞台上的一件道具（区域或通路不限）；布景不可拾取。 */
export async function resolveStageItemBySeqOnStage(
  executor: Executor,
  stageId: string,
  seq: number,
): Promise<StageItemRow> {
  const item = await loadStageItemOnStageBySeq(executor, stageId, seq);
  if (!item) {
    throw new GameError("invalid_action", `当前舞台上没有这件道具: ${seq}`);
  }
  if (item.kind === "scenery") {
    throw new GameError("invalid_action", `布景道具不能拾取: ${item.name}`);
  }
  return item;
}

/** 按道具实体序号取当前舞台上的一件 scenery 布景道具；区域与通路上的布景都算。 */
export async function resolveStageSceneryBySeq(
  executor: Executor,
  stageId: string,
  seq: number,
): Promise<StageItemRow> {
  const item = await loadStageSceneryBySeq(executor, stageId, seq);
  if (!item) {
    throw new GameError("invalid_action", `当前舞台没有这件布景道具: ${seq}`);
  }
  return item;
}

/** 控制面按 id 或舞台名定位；用于玩家 move 输入归一与校验。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveStageByControlRef(
  executor: Executor,
  world: WorldRow,
  ref: string,
): Promise<StageRow> {
  const value = ref.trim();
  if (UUID_PATTERN.test(value)) {
    const byId = await loadStageInWorldById(executor, world.id, value);
    if (byId) {
      return byId;
    }
  }
  const byName = await loadStageInWorldByName(executor, world.id, value);
  if (!byName) {
    throw new GameError("invalid_action", `目标舞台不存在: ${value}`);
  }
  return byName;
}

/** 按舞台序号定位本世界内的舞台。 */
export async function resolveStageBySeq(
  executor: Executor,
  world: WorldRow,
  targetStageSeq: StageSeq,
): Promise<StageRow> {
  const target = await loadStageInWorldBySeq(executor, world.id, targetStageSeq);
  if (!target) {
    throw new GameError("invalid_action", `目标舞台不存在（目标序号 ${targetStageSeq}）`);
  }
  return target;
}

/** 按内容 key 定位本世界内的舞台。 */
export async function resolveStageByKey(
  executor: Executor,
  world: WorldRow,
  stageKey: string,
): Promise<StageRow> {
  const target = await loadStageInWorldByKey(executor, world.id, stageKey);
  if (!target) {
    throw new GameError("invalid_action", `目标舞台不存在（目标 key ${stageKey}）`);
  }
  return target;
}

/** 按舞台序号定位相邻舞台并校验通道已通行。 */
export async function resolveAdjacentStage(
  executor: Executor,
  world: WorldRow,
  stage: StageRow,
  targetStageSeq: StageSeq,
): Promise<StageRow> {
  const target = await resolveStageBySeq(executor, world, targetStageSeq);
  const open = await isPassageOpen(executor, world.id, stage.id, target.id);
  if (!open) {
    throw new GameError(
      "invalid_action",
      `没有从 ${stage.name} 到目标序号 ${targetStageSeq} 的通道`,
    );
  }
  return target;
}

import assert from "node:assert/strict";
import { resolveGameplayRules } from "@ai-trpg/engine/rule-slots";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/pool";
import {
  actorItems,
  actors,
  dropBagItems,
  gamePlayers,
  type games,
  stageItems,
  stagePassages,
  stages,
  stageVisits,
  users,
  worlds,
} from "../db/schema";
import { GameError } from "./errors";
import { toItemState } from "./item-state/project";
import type { ActorState, StageState } from "./kernel/actor-state";
import type { GameState, GameStateSlice } from "./kernel/game-state";
import type { ItemState } from "./kernel/item-state";
import { connectionsFromPassages } from "./kernel/passages";
import type { SignatureNameState } from "./kernel/signature-name";
import type {
  ConnectionState,
  PlayerState,
  StagePassageState,
  StageVisitState,
} from "./kernel/world-state";
import { listCurrentConditions } from "./persistence/conditions";
import { latestMessageSequence, listGameMessages } from "./persistence/game-messages";
import { findGame } from "./persistence/games";
import { listSignatureNames } from "./persistence/signature-names";
import { listCurrentSignatureViews } from "./persistence/signatures";

type GameRow = typeof games.$inferSelect;
type PlayerRow = {
  id: string;
  userId: string;
};
type WorldRow = typeof worlds.$inferSelect;
type StageRow = typeof stages.$inferSelect;
type PassageRow = typeof stagePassages.$inferSelect;
type ActorRow = typeof actors.$inferSelect;
type VisitRow = typeof stageVisits.$inferSelect;
type ItemRow = typeof actorItems.$inferSelect;
type DropBagItemRow = typeof dropBagItems.$inferSelect;
type StageItemRow = typeof stageItems.$inferSelect;
type SignatureView = Awaited<ReturnType<typeof listCurrentSignatureViews>>[number];
type ConditionRow = Awaited<ReturnType<typeof listCurrentConditions>>[number];
type SignatureNameRow = Awaited<ReturnType<typeof listSignatureNames>>[number];

/** 一次装配需要的全部行：查询与映射分开，映射部分是纯函数。 */
type StateRows = {
  game: GameRow;
  ownerUsername: string;
  player: PlayerRow;
  world: WorldRow;
  stages: StageRow[];
  passages: PassageRow[];
  actors: ActorRow[];
  visits: VisitRow[];
  items: ItemRow[];
  dropBagItems: DropBagItemRow[];
  signatures: SignatureView[];
  conditions: ConditionRow[];
  stageItems: StageItemRow[];
  signatureNames: SignatureNameRow[];
};

/**
 * 读取一局游戏的完整状态（含公共事件流）；游戏不存在时抛出 GameError。
 *
 * 事件流整条取，长局的读取代价随事件数增长：判定只读 `getGameStateSlice`，要事件的地方
 * 自己分页取（快照走 `listGameMessages`）。
 */
export async function getGameState(db: Database, ref: string): Promise<GameState> {
  const slice = await getGameStateSlice(db, ref);
  return { ...slice, messages: await listGameMessages(db, slice.game.id) };
}

/**
 * 读取活状态：world、stages、actors、items、visits 与签名称呼，不含公共事件流。
 *
 * 判定与提示词渲染只依赖这些字段；公共事件流交给控制面单独取，长局的读取代价才不会
 * 随事件数增长。行之间的依赖只有五层，所以按层并发，不必十二条串行。
 */
export async function getGameStateSlice(db: Database, ref: string): Promise<GameStateSlice> {
  const game = await findGame(db, ref);
  if (!game) {
    throw new GameError("not_found", `游戏不存在: ${ref}`);
  }

  const [[playerRow], [worldRow], [ownerRow]] = await Promise.all([
    db
      .select({
        id: gamePlayers.id,
        userId: gamePlayers.userId,
      })
      .from(gamePlayers)
      .where(eq(gamePlayers.gameId, game.id))
      .limit(1),
    db.select().from(worlds).where(eq(worlds.gameId, game.id)).limit(1),
    db.select({ username: users.username }).from(users).where(eq(users.id, game.ownerId)).limit(1),
  ]);
  if (!playerRow) {
    throw new GameError("invalid_state", `游戏缺少 player: ${game.id}`);
  }
  if (!worldRow) {
    throw new GameError("invalid_state", `游戏缺少 world: ${game.id}`);
  }
  if (!ownerRow) {
    throw new GameError("invalid_state", `游戏缺少局主用户: ${game.id}`);
  }

  const [stageRows, passageRows, signatureNameRows] = await Promise.all([
    db
      .select()
      .from(stages)
      .where(eq(stages.worldId, worldRow.id))
      .orderBy(asc(stages.ordinal), asc(stages.createdAt)),
    db
      .select()
      .from(stagePassages)
      .where(eq(stagePassages.worldId, worldRow.id))
      .orderBy(asc(stagePassages.createdAt)),
    listSignatureNames(db, game.id),
  ]);
  const stageIds = stageRows.map((stage) => stage.id);

  const actorRows =
    stageIds.length === 0
      ? []
      : await db
          .select()
          .from(actors)
          .where(inArray(actors.stageId, stageIds))
          .orderBy(asc(actors.seq));
  const actorIds = actorRows.map((actor) => actor.id);

  const [visitRows, itemRows, dropBagItemRows, signatureViews, conditionRows, stageItemRows] =
    await Promise.all([
      actorIds.length === 0
        ? []
        : db
            .select()
            .from(stageVisits)
            .where(and(eq(stageVisits.gameId, game.id), inArray(stageVisits.actorId, actorIds)))
            .orderBy(asc(stageVisits.firstVisitedAt)),
      actorIds.length === 0
        ? []
        : db
            .select()
            .from(actorItems)
            .where(inArray(actorItems.actorId, actorIds))
            .orderBy(asc(actorItems.seq)),
      actorIds.length === 0
        ? []
        : db
            .select()
            .from(dropBagItems)
            .where(inArray(dropBagItems.actorId, actorIds))
            .orderBy(asc(dropBagItems.seq)),
      // 每个 actor 当前只有一条签名；外观由该签名的当前渲染行提供。
      listCurrentSignatureViews(db, actorIds),
      // 情景条件按 actor 存；只写着死者那一段，活着的人没有行。
      listCurrentConditions(db, actorIds),
      stageIds.length === 0
        ? []
        : db
            .select()
            .from(stageItems)
            .where(inArray(stageItems.stageId, stageIds))
            .orderBy(asc(stageItems.seq)),
    ]);

  return assembleState({
    game,
    ownerUsername: ownerRow.username,
    player: playerRow,
    world: worldRow,
    stages: stageRows,
    passages: passageRows,
    actors: actorRows,
    visits: visitRows,
    items: itemRows,
    dropBagItems: dropBagItemRows,
    signatures: signatureViews,
    conditions: conditionRows,
    stageItems: stageItemRows,
    signatureNames: signatureNameRows,
  });
}

/** 行 → 状态；纯函数，不读库也不做业务判定。 */
function assembleState(rows: StateRows): GameStateSlice {
  const visits = assembleVisits(rows.stages, rows.visits);
  // 舞台道具挂在区域或通路上：按 (stage, zoneKey / gateKey) 分组，读侧还原成树。
  const itemsByZone = new Map<string, ItemState[]>();
  const sceneryByZone = new Map<string, ItemState>();
  const itemsByGate = new Map<string, ItemState[]>();
  for (const item of rows.stageItems) {
    const state = toItemState(item);
    if (item.zoneKey !== null && item.gateKey === null) {
      const id = `${item.stageId}:${item.zoneKey}`;
      if (state.kind === "scenery") {
        if (sceneryByZone.has(id)) {
          throw new GameError("invalid_state", `区域至多挂一件布景: ${id}`);
        }
        sceneryByZone.set(id, state);
      } else {
        const list = itemsByZone.get(id) ?? [];
        list.push(state);
        itemsByZone.set(id, list);
      }
    } else if (item.gateKey !== null && item.zoneKey === null) {
      if (state.kind !== "scenery") {
        throw new GameError(
          "invalid_state",
          `通路上只能挂布景道具，但 ${item.name} 的大类是 ${item.kind}`,
        );
      }
      const id = `${item.stageId}:${item.gateKey}`;
      const list = itemsByGate.get(id) ?? [];
      list.push(state);
      itemsByGate.set(id, list);
    } else {
      throw new GameError(
        "invalid_state",
        `舞台道具 ${item.name} 的作用域不合法：zone_key 与 gate_key 必须二选一`,
      );
    }
  }
  const zoneKeysByStage = new Map(
    rows.stages.map((stage) => [stage.id, new Set(stage.zones.map((zone) => zone.key))]),
  );
  const gateKeysByStage = new Map(
    rows.stages.map((stage) => [stage.id, new Set((stage.gates ?? []).map((gate) => gate.key))]),
  );
  for (const item of rows.stageItems) {
    if (item.zoneKey !== null) {
      if (!zoneKeysByStage.get(item.stageId)?.has(item.zoneKey)) {
        throw new GameError(
          "invalid_state",
          `舞台道具 ${item.name} 挂在未声明的区域上: ${item.zoneKey}`,
        );
      }
    } else if (item.gateKey !== null) {
      if (!gateKeysByStage.get(item.stageId)?.has(item.gateKey)) {
        throw new GameError(
          "invalid_state",
          `布景道具 ${item.name} 挂在未声明的通路上: ${item.gateKey}`,
        );
      }
    }
  }
  for (const [id, items] of itemsByGate) {
    if (items.length > 1) {
      throw new GameError("invalid_state", `通路至多挂一件布景: ${id}`);
    }
  }

  const itemsByActor = new Map<string, ItemState[]>();
  for (const item of rows.items) {
    const list = itemsByActor.get(item.actorId) ?? [];
    list.push(toItemState(item));
    itemsByActor.set(item.actorId, list);
  }

  const dropBagItemsByActor = new Map<string, ItemState[]>();
  for (const item of rows.dropBagItems) {
    const list = dropBagItemsByActor.get(item.actorId) ?? [];
    list.push(toItemState(item));
    dropBagItemsByActor.set(item.actorId, list);
  }

  const signatureByActor = new Map(
    rows.signatures.map(({ signature, appearance }) => [
      signature.actorId,
      { signature, appearance },
    ]),
  );
  const conditionsByActor = new Map(
    rows.conditions.map((condition) => [condition.actorId, condition]),
  );

  const actorsByStage = new Map<string, ActorState[]>();
  for (const actor of rows.actors) {
    const view = signatureByActor.get(actor.id);
    if (!view) {
      throw new GameError("invalid_state", `actor 缺少签名: ${actor.name}`);
    }
    // 每个签名恒有一条当前外观行；缺行说明新签名没写外观。
    if (view.appearance === null) {
      throw new GameError(
        "invalid_state",
        `签名缺少当前外观行: ${actor.name} / ${view.signature.form}`,
      );
    }
    const condition = conditionsByActor.get(actor.id);
    const list = actorsByStage.get(actor.stageId) ?? [];
    list.push({
      id: actor.id,
      seq: actor.seq,
      key: actor.key,
      name: actor.name,
      profile: actor.profile,
      appearance: { id: view.appearance.id, text: view.appearance.text },
      conditions: condition ? { id: condition.id, text: condition.text } : null,
      signature: {
        id: view.signature.id,
        seq: view.signature.seq,
        form: view.signature.form,
      },
      stats: actor.stats,
      hp: actor.hp,
      concealed: actor.concealed,
      isDefaultPlayerActor: actor.isDefaultPlayerActor,
      equipment: actor.equipment,
      statusEffects: actor.statusEffects,
      knowledgeAccess: actor.knowledgeAccess,
      items: itemsByActor.get(actor.id) ?? [],
      dropBagItems: dropBagItemsByActor.get(actor.id) ?? [],
      actions: actor.actions,
    });
    actorsByStage.set(actor.stageId, list);
  }

  const stages: StageState[] = rows.stages.map((stage) => ({
    id: stage.id,
    seq: stage.seq,
    key: stage.key ?? stage.name,
    name: stage.name,
    profile: stage.profile,
    environment: stage.environment,
    zones: stage.zones.map((zone) => {
      const zoneScenery = sceneryByZone.get(`${stage.id}:${zone.key}`);
      return {
        id: zone.id,
        key: zone.key,
        name: zone.name,
        ...(zone.situation === undefined ? {} : { situation: zone.situation }),
        items: itemsByZone.get(`${stage.id}:${zone.key}`) ?? [],
        ...(zoneScenery === undefined ? {} : { scenery: zoneScenery }),
      };
    }),
    gates: (stage.gates ?? []).map((gate) => {
      const scenery = itemsByGate.get(`${stage.id}:${gate.key}`)?.[0];
      return {
        id: gate.id,
        seq: gate.seq,
        key: gate.key,
        name: gate.name,
        ...(gate.situation === undefined ? {} : { situation: gate.situation }),
        ...(scenery === undefined ? {} : { scenery }),
      };
    }),
    openingBriefing: stage.openingBriefing,
    ordinal: stage.ordinal,
    teleportBlocked: stage.teleportBlocked,
    actors: actorsByStage.get(stage.id) ?? [],
    actions: stage.actions,
  }));

  const passages: StagePassageState[] = rows.passages.map((passage) => ({
    id: passage.id,
    fromStageId: passage.fromStageId,
    toStageId: passage.toStageId,
    fromGateKey: passage.fromGateKey,
    toGateKey: passage.toGateKey,
    forward: passage.forward,
    backward: passage.backward,
  }));
  // 有向边由通道派生；图、路线、移动与旧图谱读它。
  const connections: ConnectionState[] = connectionsFromPassages(passages);

  const player: PlayerState = {
    id: rows.player.id,
    userId: rows.player.userId,
  };

  const signatureNames: SignatureNameState[] = rows.signatureNames.map((row) => ({
    observerActorId: row.observerActorId,
    signatureId: row.signatureId,
    name: row.name,
    source: row.source === "content" ? "content" : "self",
    learnedStageId: row.learnedStageId,
  }));

  return {
    game: {
      id: rows.game.id,
      ownerId: rows.game.ownerId,
      ownerUsername: rows.ownerUsername,
      name: rows.game.name,
      slug: rows.game.slug,
      status: rows.game.status,
      contentVersion: rows.game.contentVersion,
      version: rows.game.version,
      clock: rows.game.clock,
      createdAt: rows.game.createdAt.toISOString(),
      updatedAt: rows.game.updatedAt.toISOString(),
    },
    player,
    world: {
      id: rows.world.id,
      seq: rows.world.seq,
      name: rows.world.name,
      key: rows.world.key,
      profile: rows.world.profile,
      campaignSetting: rows.world.campaignSetting,
      globalRules: rows.world.globalRules,
      functionPrompts: rows.world.functionPrompts,
      gameplayRules: resolveGameplayRules(rows.world.gameplayRules ?? undefined),
      actions: rows.world.actions,
      stages,
      passages,
      connections,
    },
    signatureNames,
    visits,
  };
}

/**
 * 访问历史按首次到访排序。
 *
 * 同一回合的多次到达共享同一个 `now`，时间并列时用舞台序号兜底，保证读出的顺序可复现。
 */
function assembleVisits(stages: readonly StageRow[], rows: readonly VisitRow[]): StageVisitState[] {
  const stageOrdinal = new Map(stages.map((stage) => [stage.id, stage.ordinal]));
  const ordinalOf = (stageId: string): number => {
    const ordinal = stageOrdinal.get(stageId);
    // 到访记录由外键指向 stages，actor 又属于本 world，所以这里不可能缺失；
    // 真缺失说明数据被改坏，宁可当场炸，也不排序成 0 悄悄混进列表开头。
    assert(ordinal !== undefined, `访问历史指向了本局之外的舞台: ${stageId}`);
    return ordinal;
  };
  return rows
    .map((visit) => ({
      actorId: visit.actorId,
      stageId: visit.stageId,
      firstVisitedAt: visit.firstVisitedAt.toISOString(),
      lastVisitedAt: visit.lastVisitedAt.toISOString(),
    }))
    .sort(
      (left, right) =>
        left.firstVisitedAt.localeCompare(right.firstVisitedAt) ||
        ordinalOf(left.stageId) - ordinalOf(right.stageId) ||
        left.actorId.localeCompare(right.actorId),
    );
}

/**
 * 回合结束时的交付：活状态切片 + 事件流游标，两条查询互不依赖，一起发。
 *
 * 状态与游标各自独立成形，调用方拿游标按 `afterSequence` 增量拉本回合的事件流。
 */
export async function readTurnDelivery(
  db: Database,
  gameId: string,
): Promise<{ state: GameStateSlice; messageCursor: number }> {
  const [state, messageCursor] = await Promise.all([
    getGameStateSlice(db, gameId),
    latestMessageSequence(db, gameId),
  ]);
  return { state, messageCursor };
}

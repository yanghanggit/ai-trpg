import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors, dropBagItems, games } from "../src/db/schema";
import { saveSnapshot } from "../src/debug/snapshot";
import { getGameState } from "../src/game/game-state";
import type { GameState } from "../src/game/kernel/game-state";
import type { ItemState } from "../src/game/kernel/item-state";
import type { MessagePayload } from "../src/game/kernel/message-payload";
import type { RoundState } from "../src/game/kernel/round";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { claimOpeningKind, getGameMemories, loadAgentMemory } from "../src/game/memory/store";
import { recordConditions } from "../src/game/persistence/conditions";
import { ensureCorpseTask, markCorpseTaskFinished } from "../src/game/persistence/corpse-tasks";
import { setStageZones } from "../src/game/persistence/stages";
import { abandonGameOp, closeGameOp, createGameOp, takeControlOp } from "../src/game-ops/play";
import { restoreSnapshotOp } from "../src/game-ops/restore";
import { completeRoundOp, createRoundOp, readRoundOp } from "../src/game-ops/round";
import { snapshotGame } from "../src/game-ops/snapshot-game";
import { JobStore } from "../src/jobs/store";
import { playerTurn } from "./player-turn";
import { expectSignatureInvariants } from "./signature-invariants";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const NAVE = "断钟中殿";
const PROTAGONIST = "守烬人";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Names = {
  stage: Map<string, string>;
  actor: Map<string, string>;
  item: Map<string, string>;
  signature: Map<string, string>;
};

function idsToNames(state: GameState): Names {
  const actors = state.world.stages.flatMap((stage) => stage.actors);
  const items = [
    ...actors.flatMap((actor) => [...actor.items, ...actor.dropBagItems]),
    ...state.world.stages.flatMap((stage) => stage.zones.flatMap((zone) => zone.items)),
  ];
  return {
    stage: new Map(state.world.stages.map((stage) => [stage.id, stage.name])),
    actor: new Map(actors.map((actor) => [actor.id, actor.name])),
    item: new Map(items.map((item) => [item.id, item.name])),
    signature: new Map(actors.map((actor) => [actor.signature.id, actor.name])),
  };
}

function itemView(item: ItemState) {
  return {
    seq: item.seq,
    key: item.key,
    name: item.name,
    look: item.look,
    ...(item.description === undefined ? {} : { description: item.description }),
    kind: item.kind,
    count: item.count,
    stats: item.stats,
    maxTargets: item.maxTargets,
    affixes: item.affixes,
    actions: item.actions,
    participatesInAppearance: item.kind === "accessory" ? item.participatesInAppearance : false,
    components: item.components,
  };
}

/** 参数里的实体 id 换成名字；指向已销毁实体的引用与分叉侧一样直接丢掉。 */
function payloadView(payload: MessagePayload, names: Names): Record<string, unknown> {
  const view: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
      view[key] = value;
      continue;
    }
    const stage = names.stage.get(value);
    if (stage !== undefined) {
      view[key] = `舞台:${stage}`;
      continue;
    }
    const actor = names.actor.get(value);
    if (actor !== undefined) {
      view[key] = `角色:${actor}`;
      continue;
    }
    const item = names.item.get(value);
    if (item !== undefined) {
      view[key] = `道具:${item}`;
    }
  }
  return view;
}

/**
 * 一局的可比投影：去掉 id 与行时间，只留快照声称保留的东西。
 */
function project(state: GameState) {
  const names = idsToNames(state);
  const actors = state.world.stages.flatMap((stage) => stage.actors);
  return {
    turnClock: state.game.turnClock,
    roundClock: state.game.roundClock,
    contentVersion: state.game.contentVersion,
    ownerUsername: state.game.ownerUsername,
    world: {
      seq: state.world.seq,
      name: state.world.name,
      key: state.world.key,
      profile: state.world.profile,
      campaignSetting: state.world.campaignSetting,
      globalRules: state.world.globalRules,
      functionPrompts: state.world.functionPrompts,
      gameplayRules: state.world.gameplayRules,
      actions: state.world.actions,
    },
    stages: state.world.stages.map((stage) => ({
      seq: stage.seq,
      key: stage.key,
      name: stage.name,
      profile: stage.profile,
      environment: stage.environment,
      ordinal: stage.ordinal,
      teleportBlocked: stage.teleportBlocked,
      openingBriefing: stage.openingBriefing,
      actions: stage.actions,
      zones: stage.zones.map((zone) => ({
        key: zone.key,
        name: zone.name,
        situation: zone.situation,
        items: zone.items.map(itemView),
      })),
      actors: stage.actors.map((actor) => ({
        seq: actor.seq,
        key: actor.key,
        name: actor.name,
        profile: actor.profile,
        hp: actor.hp,
        stats: actor.stats,
        concealed: actor.concealed,
        isDefaultPlayerActor: actor.isDefaultPlayerActor,
        equipment: actor.equipment,
        statusEffects: actor.statusEffects,
        knowledgeAccess: actor.knowledgeAccess,
        actions: actor.actions,
        appearance: actor.appearance.text,
        conditions: actor.conditions,
        signature: { seq: actor.signature.seq, form: actor.signature.form },
        items: actor.items.map(itemView),
        dropBagItems: actor.dropBagItems.map(itemView),
      })),
    })),
    passages: state.world.passages
      .map((passage) => ({
        from: names.stage.get(passage.fromStageId),
        to: names.stage.get(passage.toStageId),
        fromGateKey: passage.fromGateKey,
        toGateKey: passage.toGateKey,
        forward: passage.forward,
        backward: passage.backward,
      }))
      .sort((left, right) => `${left.from}-${left.to}`.localeCompare(`${right.from}-${right.to}`)),
    signatureNames: state.signatureNames
      .map((entry) => ({
        observer: names.actor.get(entry.observerActorId),
        subject: names.signature.get(entry.signatureId),
        name: entry.name,
        source: entry.source,
        learnedStage: entry.learnedStageId === null ? null : names.stage.get(entry.learnedStageId),
      }))
      .sort((left, right) =>
        `${left.observer}-${left.subject}`.localeCompare(`${right.observer}-${right.subject}`),
      ),
    visits: state.visits
      .map((visit) => ({
        actor: names.actor.get(visit.actorId),
        stage: names.stage.get(visit.stageId),
        firstVisitedAt: visit.firstVisitedAt,
        lastVisitedAt: visit.lastVisitedAt,
      }))
      .sort((left, right) =>
        `${left.actor}-${left.stage}`.localeCompare(`${right.actor}-${right.stage}`),
      ),
    messages: state.messages.map((message) => ({
      sequence: message.sequence,
      turnClock: message.turnClock,
      kind: message.kind,
      content: message.content,
      stage: message.stageId === null ? null : names.stage.get(message.stageId),
      source: message.sourceActorId === null ? null : names.actor.get(message.sourceActorId),
      target: message.targetActorId === null ? null : names.actor.get(message.targetActorId),
      payload: payloadView(message.payload, names),
    })),
    actorCount: actors.length,
  };
}

/** 顺位投影：去掉 id，把引用换成名字。 */
function projectOrder(order: RoundState, state: GameState) {
  const names = idsToNames(state);
  const actorName = (id: string) => names.actor.get(id) ?? id;
  const stageName = (id: string) => names.stage.get(id) ?? id;
  return {
    layout: order.layout,
    status: order.status,
    createdAt: order.createdAt,
    completedAt: order.completedAt,
    turnClock: order.turnClock,
    roundClock: order.roundClock,
    gameVersion: order.gameVersion,
    slots: order.slots.map((slot) => ({
      actor: actorName(slot.actorId),
      actorName: slot.actorName,
      agility: slot.agility,
      lane: slot.laneId === null ? null : stageName(slot.laneId),
      alive: slot.alive,
      control: slot.control,
      acted: slot.acted,
      empty: slot.empty,
    })),
    nextActors: order.nextActors.map((next) => ({
      actor: actorName(next.actorId),
      actorName: next.actorName,
      control: next.control,
      alive: next.alive,
      lane: next.laneId === null ? null : stageName(next.laneId),
    })),
    worldTurnPending: order.worldTurnPending,
    stageTurns: order.stageTurns.map((stage) => ({
      stage: stageName(stage.stageId),
      name: stage.name,
      turns: stage.turns,
    })),
  };
}

describe.skipIf(!testDatabaseUrl)("snapshot restore", () => {
  let handle: DatabaseHandle;
  let snapshotRoot: string;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    snapshotRoot = await mkdtemp(join(tmpdir(), "ai-trpg-restore-"));
  });

  afterAll(async () => {
    await handle.pool.end();
    await rm(snapshotRoot, { recursive: true, force: true });
  });

  async function playedGame(name: string) {
    const created = await createGameOp(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    const initial = await getGameState(handle.db, created.state.game.slug);
    for (const stage of initial.world.stages) {
      if (stage.zones.length === 0) {
        continue;
      }
      await setStageZones(
        handle.db,
        stage.id,
        stage.zones.map((zone, index) => ({
          id: zone.id,
          key: zone.key,
          name: zone.name,
          ...(index === 0 ? { situation: `${zone.name}上落了一层新灰。` } : {}),
        })),
      );
    }
    // 走一步，留一条带舞台 id 的公共事件。
    await playerTurn(handle.db, created.state.game.slug, PROTAGONIST, { kind: "move", to: NAVE });
    return created.state.game.slug;
  }

  it("读档后源局自动放弃但数据保留，新局等价且可继续", async () => {
    const sourceSlug = await playedGame("灰烬分叉局");
    const source = await getGameState(handle.db, sourceSlug);
    const [sourceBefore] = await handle.db
      .select({ version: games.version })
      .from(games)
      .where(eq(games.id, source.game.id));
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });

    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );

    expect(restored.game.id).not.toBe(source.game.id);
    expect(restored.game.slug).not.toBe(sourceSlug);
    expect(restored.game.status).toBe("active");
    expect(restored.from).toMatchObject({
      game: sourceSlug,
      snapshotId: snapshot.snapshot.manifest.snapshotId,
      gameId: source.game.id,
    });

    const [sourceRow] = await handle.db
      .select({
        status: games.status,
        version: games.version,
        abandonedAt: games.abandonedAt,
      })
      .from(games)
      .where(eq(games.id, source.game.id));
    expect(sourceRow).toMatchObject({ status: "active", abandonedAt: expect.any(Date) });
    expect(sourceRow?.version).toBeGreaterThan(sourceBefore?.version ?? 0);

    const forked = await getGameState(handle.db, restored.game.id);
    expect(project(forked)).toEqual(project(source));
    for (const [stageIndex, stage] of forked.world.stages.entries()) {
      for (const [zoneIndex, zone] of stage.zones.entries()) {
        expect(zone.id).not.toBe(source.world.stages[stageIndex]?.zones[zoneIndex]?.id);
      }
    }
    // 签名与外观两条写入也要守住不变式。
    await expectSignatureInvariants(
      handle.db,
      forked.world.stages.flatMap((stage) => stage.actors).map((actor) => actor.id),
    );

    // 新局可继续推进，源局数据不变。
    await playerTurn(handle.db, restored.game.slug, PROTAGONIST, { kind: "wait" });
    const forkedAfter = await getGameState(handle.db, restored.game.id);
    const sourceAfter = await getGameState(handle.db, sourceSlug);
    expect(forkedAfter.game.turnClock).toBe(source.game.turnClock + 1);
    expect(forkedAfter.game.roundClock).toBe(source.game.roundClock);
    expect(forkedAfter.messages.length).toBe(source.messages.length + 1);
    expect(project(sourceAfter)).toEqual(project(source));
  });

  it("顺位、回合账与角色控制绑定一起还原，分叉局从同一格继续", async () => {
    const sourceSlug = await playedGame("灰烬续局");
    await createRoundOp(handle.db, sourceSlug);
    await playerTurn(handle.db, sourceSlug, PROTAGONIST, { kind: "wait" });
    await takeControlOp(handle.db, sourceSlug, "提灯修士");

    const source = await getGameState(handle.db, sourceSlug);
    const sourceOrder = (await readRoundOp(handle.db, sourceSlug)).round as RoundState;
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );

    const forked = await getGameState(handle.db, restored.game.id);
    const forkedOrder = (await readRoundOp(handle.db, restored.game.slug)).round as RoundState;
    expect(forkedOrder).not.toBeNull();
    expect(projectOrder(forkedOrder, forked)).toEqual(projectOrder(sourceOrder, source));

    const controls = new Map(forkedOrder.slots.map((slot) => [slot.actorName, slot.control]));
    expect(controls.get("提灯修士")).toBe("player");
    expect(controls.get("守烬人")).toBe("agent");

    // 分叉局继续在同一个行动轮与同一份回合账上推进。
    await playerTurn(handle.db, restored.game.slug, "提灯修士", { kind: "wait" });
    const continued = (await readRoundOp(handle.db, restored.game.slug)).round as RoundState;
    expect(continued.slots.find((slot) => slot.actorName === "提灯修士")?.acted).toBe(true);
    expect(continued.slots.find((slot) => slot.actorName === "守烬人")?.acted).toBe(true);
  });

  it("快照恢复保留回合时刻与行动轮时刻", async () => {
    const sourceSlug = await playedGame("灰烬双时刻存档局");
    const first = await createRoundOp(handle.db, sourceSlug);
    await completeRoundOp(handle.db, sourceSlug, first.round.id);
    await createRoundOp(handle.db, sourceSlug);

    const source = await getGameState(handle.db, sourceSlug);
    expect(source.game.roundClock).toBe(1);
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );

    const forked = await getGameState(handle.db, restored.game.id);
    expect(forked.game.turnClock).toBe(source.game.turnClock);
    expect(forked.game.roundClock).toBe(1);
    const forkedOrder = (await readRoundOp(handle.db, restored.game.slug)).round as RoundState;
    expect(forkedOrder.roundClock).toBe(1);
  });

  it("有活跃作业或待收尾尸体任务时拒绝快照，收尾后恢复可存", async () => {
    const sourceSlug = await playedGame("灰烬静止存档局");
    const source = await getGameState(handle.db, sourceSlug);
    const store = new JobStore(handle.db);
    const job = await store.enqueue({
      kind: "turn.actor.player",
      payload: { gameId: source.game.id },
      gameId: source.game.id,
    });
    await expect(snapshotGame(handle.db, sourceSlug, { root: snapshotRoot })).rejects.toThrow(
      "活跃作业",
    );

    await store.requestCancel(job.jobId);
    // 阻断作业清掉后还要挡待收尾的尸体任务。
    const stage = source.world.stages[0];
    const actor = stage?.actors[0];
    if (stage === undefined || actor === undefined) {
      throw new Error("测试局缺少舞台或角色");
    }
    const task = await ensureCorpseTask(handle.db, {
      gameId: source.game.id,
      actorId: actor.id,
      actorName: actor.name,
      stageId: stage.id,
    });
    await expect(snapshotGame(handle.db, sourceSlug, { root: snapshotRoot })).rejects.toThrow(
      "尸体任务",
    );

    await markCorpseTaskFinished(handle.db, task.id, { error: null });
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    expect(snapshot.snapshot.manifest.parts).toContain("rounds.json");
    expect(snapshot.snapshot.manifest.parts).toContain("actor-controls.json");
  });

  it("快照恢复保留区域现状并忽略未知字段", async () => {
    const sourceSlug = await playedGame("灰烬旧区域描述局");
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const world = snapshot.snapshot.world as unknown as {
      world: {
        stages: { zones: (Record<string, unknown> & { key: string; situation?: string })[] }[];
      };
    };
    const legacyWorld = {
      ...(snapshot.snapshot.world as unknown as Record<string, unknown>),
      world: {
        ...world.world,
        stages: world.world.stages.map((stage) => ({
          ...stage,
          zones: stage.zones.map((zone) => ({
            ...zone,
            description: "旧快照留下的区域描述。",
          })),
        })),
      },
    } as unknown as typeof snapshot.snapshot.world;
    const legacy = await saveSnapshot({
      root: snapshotRoot,
      user: DEVELOPER_USER.username,
      game: sourceSlug,
      snapshotId: "legacy-zone-description",
      world: legacyWorld,
      session: snapshot.snapshot.session,
      parts: snapshot.snapshot.parts,
    });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      legacy.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const state = await getGameState(handle.db, restored.game.slug);
    const zones = state.world.stages.flatMap((stage) => stage.zones);
    expect(zones.length).toBeGreaterThan(0);
    expect(zones[0]?.situation).toBe("门闩上落了一层新灰。");
    expect(zones.every((zone) => !("description" in zone))).toBe(true);
  });

  it("旧快照没有行动轮与绑定 parts 时仍按原口径绑回默认可控角色", async () => {
    const sourceSlug = await playedGame("灰烬旧快照局");
    await createRoundOp(handle.db, sourceSlug);
    await takeControlOp(handle.db, sourceSlug, "提灯修士");
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const legacyParts = Object.fromEntries(
      Object.entries(snapshot.snapshot.parts).filter(
        ([path]) => path !== "rounds.json" && path !== "actor-controls.json",
      ),
    );
    const legacy = await saveSnapshot({
      root: snapshotRoot,
      user: DEVELOPER_USER.username,
      game: sourceSlug,
      snapshotId: "legacy-no-runtime",
      world: snapshot.snapshot.world,
      session: snapshot.snapshot.session,
      parts: legacyParts,
    });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      legacy.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    expect((await readRoundOp(handle.db, restored.game.slug)).round).toBeNull();
    // 默认可控角色重新可提交，调试接管到提灯修士的绑定没有被带过来。
    await expect(
      playerTurn(handle.db, restored.game.slug, PROTAGONIST, { kind: "wait" }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      playerTurn(handle.db, restored.game.slug, "提灯修士", { kind: "wait" }),
    ).rejects.toThrow("没有玩家端绑定");
  });

  it("带过来的是记忆本身：条数、内容与开场标记都不重来", async () => {
    const sourceSlug = await playedGame("灰烬记忆局");
    const source = await getGameState(handle.db, sourceSlug);
    // 手工抢一次开场标记：验证分叉没有把它洗掉。
    const [stage] = source.world.stages;
    if (stage === undefined) {
      throw new Error("测试局没有舞台");
    }
    const stageMemory = await loadAgentMemory(handle.db, source.game.id, "stage", stage.id);
    if (stageMemory === undefined) {
      throw new Error("舞台缺少记忆");
    }
    await claimOpeningKind(handle.db, stageMemory, MEMORY_KINDS.stageOpeningBriefing);

    const before = await getGameMemories(handle.db, source.game.id);
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((memory) => memory.openingKinds.length > 0)).toBe(true);
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });

    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const after = await getGameMemories(handle.db, restored.game.id);

    const projectMemory = (memory: (typeof after)[number]) => ({
      ownerType: memory.ownerType,
      name: memory.name,
      contextUsageRatio: memory.contextUsageRatio,
      openingKinds: [...memory.openingKinds].sort(),
      messages: memory.messages.map((message) => ({
        sequence: message.sequence,
        type: message.type,
        content: message.content,
        toolCallId: message.toolCallId ?? null,
        toolCalls: message.toolCalls ?? null,
        metadata: message.metadata ?? null,
        createdAt: message.createdAt,
      })),
    });
    expect(after.map(projectMemory)).toEqual(before.map(projectMemory));
  });

  it("尸体分叉过来仍是收尾过的尸体，不再演一遍死亡", async () => {
    const sourceSlug = await playedGame("灰烬尸局");
    const source = await getGameState(handle.db, sourceSlug);
    const victim = source.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (victim === undefined) {
      throw new Error("测试局缺少配角");
    }
    // 引擎的尸体收尾也写这两处：hp 归零、一条 dead 当前条件。
    const now = new Date();
    await handle.db
      .update(actors)
      .set({ hp: 0, deathDeclaredAt: now })
      .where(eq(actors.id, victim.id));
    await recordConditions(handle.db, {
      gameId: source.game.id,
      actorId: victim.id,
      text: "仰倒在石阶上，血顺着台阶往下淌，胸口塌了一块。",
      source: "runtime",
      now,
    });
    const tokenComponents = [
      {
        key: "token-plank",
        name: "木牌坯",
        look: "一块削平过的薄木板。",
        kind: "material" as const,
        count: 1,
        components: [],
      },
    ];
    await handle.db.insert(dropBagItems).values({
      id: crypto.randomUUID(),
      seq: 999,
      actorId: victim.id,
      key: "corpse-token",
      name: "尸牌",
      look: "挂在尸体腰间的一块木牌。",
      kind: "special",
      components: tokenComponents,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      affixes: {},
      actions: [],
    });
    await handle.db.insert(dropBagItems).values({
      id: crypto.randomUUID(),
      seq: 1000,
      actorId: victim.id,
      key: "corpse-coins",
      name: "铜币",
      look: "一把混着铜锈的硬币。",
      kind: "currency",
      count: 12,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      affixes: {},
      actions: [],
    });

    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const forked = await getGameState(handle.db, restored.game.id);
    const corpse = forked.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(corpse?.hp).toBe(0);
    expect(corpse?.conditions?.text).toBe("仰倒在石阶上，血顺着台阶往下淌，胸口塌了一块。");
    expect(corpse?.dropBagItems.map((item) => item.name)).toEqual(["尸牌", "铜币"]);
    expect(corpse?.dropBagItems.find((item) => item.kind === "currency")?.count).toBe(12);
    expect(corpse?.dropBagItems.find((item) => item.name === "尸牌")?.components).toEqual(
      tokenComponents,
    );

    // 收尾时间不在投影里：分叉按「尸体已收过尾」推出来，否则会再死一次。
    const [row] = await handle.db
      .select()
      .from(actors)
      .where(eq(actors.id, corpse?.id ?? ""));
    expect(row?.deathDeclaredAt).not.toBeNull();
  });

  it("源局有活跃作业时拒绝读档，取消后读档并放弃源局", async () => {
    const sourceSlug = await playedGame("灰烬读档作业阻塞局");
    const source = await getGameState(handle.db, sourceSlug);
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const store = new JobStore(handle.db);
    const job = await store.enqueue({
      kind: "turn.actor.player",
      payload: { gameId: source.game.id },
      gameId: source.game.id,
    });
    await expect(
      restoreSnapshotOp(
        handle.db,
        sourceSlug,
        snapshot.snapshot.manifest.snapshotId,
        {},
        { root: snapshotRoot },
      ),
    ).rejects.toThrow("活跃作业");

    const [blocked] = await handle.db
      .select({ abandonedAt: games.abandonedAt })
      .from(games)
      .where(eq(games.id, source.game.id));
    expect(blocked?.abandonedAt).toBeNull();

    await store.requestCancel(job.jobId);
    await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const [abandoned] = await handle.db
      .select({ abandonedAt: games.abandonedAt })
      .from(games)
      .where(eq(games.id, source.game.id));
    expect(abandoned?.abandonedAt).toBeInstanceOf(Date);
  });

  it("放弃的源局分叉出来是未放弃的进行中局", async () => {
    const sourceSlug = await playedGame("灰烬放弃局");
    await abandonGameOp(handle.db, sourceSlug);
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const [row] = await handle.db
      .select({ status: games.status, abandonedAt: games.abandonedAt })
      .from(games)
      .where(eq(games.id, restored.game.id));
    expect(row).toMatchObject({ status: "active", abandonedAt: null });
  });

  it("关闭的源局分叉出来仍是进行中的一局，源局保持关闭并被放弃", async () => {
    const sourceSlug = await playedGame("灰烬关闭局");
    const source = await getGameState(handle.db, sourceSlug);
    await closeGameOp(handle.db, sourceSlug, {
      reason: "测试归档",
      closedBy: DEVELOPER_USER.username,
    });
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });

    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    expect(restored.game.status).toBe("active");
    const [sourceRow] = await handle.db
      .select({ status: games.status, abandonedAt: games.abandonedAt })
      .from(games)
      .where(eq(games.id, source.game.id));
    expect(sourceRow).toMatchObject({ status: "closed", abandonedAt: expect.any(Date) });
  });

  it("快照不存在与缺记忆时明确失败", async () => {
    const sourceSlug = await playedGame("灰烬缺件局");
    await expect(
      restoreSnapshotOp(
        handle.db,
        sourceSlug,
        "2099-01-01_00-00-00-000",
        {},
        { root: snapshotRoot },
      ),
    ).rejects.toThrow("快照不存在");

    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const stripped = await saveSnapshot({
      root: snapshotRoot,
      user: DEVELOPER_USER.username,
      game: sourceSlug,
      snapshotId: "stripped",
      world: snapshot.snapshot.world,
    });
    await expect(
      restoreSnapshotOp(
        handle.db,
        sourceSlug,
        stripped.manifest.snapshotId,
        {},
        { root: snapshotRoot },
      ),
    ).rejects.toThrow("不含记忆");
  });

  it("restores all attached items on zones and gates", async () => {
    const scenery = (key: string, name: string, look: string) => ({
      key,
      name,
      look,
      kind: "scenery" as const,
    });
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              zones: (stage.zones ?? []).map((zone) =>
                zone.key === "latch"
                  ? {
                      ...zone,
                      items: [
                        ...(zone.items ?? []),
                        scenery("zone-s1", "区域布景甲", "区域里的第一件布景。"),
                        scenery("zone-s2", "区域布景乙", "区域里的第二件布景。"),
                      ],
                    }
                  : zone,
              ),
              gates: (stage.gates ?? []).map((gate) =>
                gate.key === "latch"
                  ? {
                      ...gate,
                      items: [
                        scenery("gate-s1", "通路布景甲", "通路上的第一件布景。"),
                        scenery("gate-s2", "通路布景乙", "通路上的第二件布景。"),
                      ],
                    }
                  : gate,
              ),
            }
          : stage,
      ),
    };
    const created = await createGameOp(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多布景恢复局",
      world,
    });
    const sourceSlug = created.state.game.slug;
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    const state = await getGameState(handle.db, restored.game.id);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    expect(
      stage?.zones.find((zone) => zone.key === "latch")?.items.map((item) => item.name),
    ).toEqual(["区域布景甲", "区域布景乙"]);
    expect(
      stage?.gates.find((gate) => gate.key === "latch")?.items.map((item) => item.name),
    ).toEqual(["通路布景甲", "通路布景乙"]);
  });

  it("显式 slug 撞车时不建半局", async () => {
    const sourceSlug = await playedGame("灰烬撞名局");
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });
    const snapshotId = snapshot.snapshot.manifest.snapshotId;
    await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshotId,
      { slug: "forked-fixed" },
      { root: snapshotRoot },
    );

    await expect(
      restoreSnapshotOp(
        handle.db,
        sourceSlug,
        snapshotId,
        { slug: "forked-fixed" },
        { root: snapshotRoot },
      ),
    ).rejects.toThrow("slug 已被占用");
  });
});

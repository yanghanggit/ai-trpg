import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors } from "../src/db/schema";
import { saveSnapshot } from "../src/debug/snapshot";
import { snapshotGame } from "../src/debug/snapshot-game";
import {
  claimOpeningKind,
  type GameState,
  getGameMemories,
  getGameState,
  type ItemState,
  loadAgentMemory,
  MEMORY_KINDS,
  type MessagePayload,
  playerMove,
  playerWait,
  recordConditions,
} from "../src/game";
import { closeGameOp, createGameOp, restoreSnapshotOp } from "../src/game-ops";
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
    ...actors.flatMap((actor) => actor.items),
    ...state.world.stages.flatMap((stage) => stage.anchors.flatMap((anchor) => anchor.items)),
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
    description: item.description,
    kind: item.kind,
    count: item.count,
    stats: item.stats,
    maxTargets: item.maxTargets,
    affixes: item.affixes,
    actions: item.actions,
    appearsInAppearance: item.appearsInAppearance,
    source: item.kind === "material" ? item.source : null,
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
    clock: state.game.clock,
    contentVersion: state.game.contentVersion,
    player: { username: state.player.username, role: state.player.role },
    world: {
      seq: state.world.seq,
      name: state.world.name,
      contentKey: state.world.contentKey,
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
      anchors: stage.anchors.map((anchor) => ({
        key: anchor.key,
        label: anchor.label,
        description: anchor.description,
        items: anchor.items.map(itemView),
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
        appearanceStale: actor.appearanceStale,
        statusEffects: actor.statusEffects,
        knowledgeAccess: actor.knowledgeAccess,
        actions: actor.actions,
        appearance: actor.appearance.text,
        conditions: {
          key: actor.conditions.key,
          life: actor.conditions.life,
          cause: actor.conditions.cause,
          posture: actor.conditions.posture,
          surface: actor.conditions.surface,
          structure: actor.conditions.structure,
        },
        signature: { seq: actor.signature.seq, form: actor.signature.form },
        items: actor.items.map(itemView),
      })),
    })),
    passages: state.world.passages
      .map((passage) => ({
        from: names.stage.get(passage.fromStageId),
        to: names.stage.get(passage.toStageId),
        fromAnchorKey: passage.fromAnchorKey,
        toAnchorKey: passage.toAnchorKey,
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
      clock: message.clock,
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

describe.skipIf(!testDatabaseUrl)("snapshot restore", () => {
  let handle: DatabaseHandle;
  let snapshotRoot: string;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
    snapshotRoot = await mkdtemp(join(tmpdir(), "ai-trpg-restore-"));
  });

  afterAll(async () => {
    await handle.pool.end();
    await rm(snapshotRoot, { recursive: true, force: true });
  });

  async function playedGame(name: string) {
    const created = await createGameOp(handle.db, {
      username: DEMO_USER.username,
      name,
      world: TEST_WORLD,
    });
    // 走一步，留一条带舞台 id 的公共事件。
    await playerMove(handle.db, created.state.game.slug, PROTAGONIST, { targetStageRef: NAVE });
    return created.state.game.slug;
  }

  it("从快照分叉出一局等价的新局，两个局各自可写", async () => {
    const sourceSlug = await playedGame("灰烬分叉局");
    const source = await getGameState(handle.db, sourceSlug);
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

    const forked = await getGameState(handle.db, restored.game.id);
    expect(project(forked)).toEqual(project(source));
    // 分叉是手写「签名 + 外观」两条写入的地方：不变式跟着快照一起搬过来。
    await expectSignatureInvariants(
      handle.db,
      forked.world.stages.flatMap((stage) => stage.actors).map((actor) => actor.id),
    );

    // 分叉之后互不影响：在分叉局里落一个回合。
    await playerWait(handle.db, restored.game.slug, PROTAGONIST);
    const forkedAfter = await getGameState(handle.db, restored.game.id);
    const sourceAfter = await getGameState(handle.db, sourceSlug);
    expect(forkedAfter.game.clock).toBe(source.game.clock + 1);
    expect(forkedAfter.messages.length).toBe(source.messages.length + 1);
    expect(project(sourceAfter)).toEqual(project(source));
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
    // 引擎的死亡收尾也写这两处：hp 归零、一条 dead 当前条件。
    const now = new Date();
    await handle.db
      .update(actors)
      .set({ hp: 0, deathDeclaredAt: now })
      .where(eq(actors.id, victim.id));
    await recordConditions(handle.db, {
      gameId: source.game.id,
      actorId: victim.id,
      key: "death:test",
      life: "dead",
      cause: "strike",
      posture: "仰倒在石阶上",
      surface: "血顺着台阶往下淌",
      structure: "胸口塌了一块",
      source: "runtime",
      input: {
        task: "death",
        form: victim.signature.form,
        cause: "strike",
        memoryCursor: "-",
        contentVersion: source.game.contentVersion,
        model: null,
      },
      now,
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
    expect(corpse).toMatchObject({
      hp: 0,
      conditions: { key: "death:test", life: "dead", cause: "strike" },
    });

    // 收尾时间不在投影里：分叉按「尸体已收过尾」推出来，否则会再死一次。
    const [row] = await handle.db
      .select()
      .from(actors)
      .where(eq(actors.id, corpse?.id ?? ""));
    expect(row?.deathDeclaredAt).not.toBeNull();
  });

  it("关闭的源局分叉出来仍是进行中的一局", async () => {
    const sourceSlug = await playedGame("灰烬关闭局");
    await closeGameOp(handle.db, sourceSlug, { reason: "测试归档", closedBy: DEMO_USER.username });
    const snapshot = await snapshotGame(handle.db, sourceSlug, { root: snapshotRoot });

    const restored = await restoreSnapshotOp(
      handle.db,
      sourceSlug,
      snapshot.snapshot.manifest.snapshotId,
      {},
      { root: snapshotRoot },
    );
    expect(restored.game.status).toBe("active");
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
      user: DEMO_USER.username,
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

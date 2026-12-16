import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { GAMEPLAY_RULES } from "@ai-trpg/engine/rules";
import { EMPTY_STATS } from "@ai-trpg/engine/stats";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actionOrderTurns, actors, worlds } from "../src/db/schema";
import {
  allActors,
  foldTurns,
  getGameMeta,
  getGameState,
  getGameStateSlice,
  lanesOf,
  listGameMessages,
  nextSlotsOf,
  recordActorTurn,
  worldPendingOf,
} from "../src/game";
import type { ActionOrderState } from "../src/game/kernel/types";
import {
  advanceAgentTurns,
  assertOperatorMayAdvance,
  completeActionOrderOp,
  createActionOrderOp,
  passTurn,
  readActionOrderOp,
  removeActionOrderOp,
  submitPlayerAction,
  takeControlOp,
} from "../src/game-ops";
import { DEVELOPER_USER } from "../src/identity";
import { ChatCompletionResult, type ChatCompletionService } from "../src/llm";
import { createGameWithoutSeat } from "./engine-game";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

/** 本局规则快照里关掉敏捷口径：先后只剩实体序号兜底。 */
const ORDER_OFF = {
  ...GAMEPLAY_RULES,
  actionOrder: { plugin: "agility-order", version: 1, params: { enabled: false } },
};

/** 只提交一次 wait：回合能落账，但什么都不改，方便只看账。 */
class WaitService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = [
      { id: "call-1", type: "function" as const, function: { name: "wait", arguments: "{}" } },
      {
        id: "call-2",
        type: "function" as const,
        function: { name: "finish_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 卡在服务里的一个回合：让第一发推进占着位置，直到测试放行。 */
class BlockingService implements ChatCompletionService {
  private readonly started = deferred();
  private readonly gate = deferred();

  /** 第一发已经进入模型调用，也就是已经占住那个位置。 */
  readonly entered = this.started.promise;

  release(): void {
    this.gate.resolve();
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.started.resolve();
    await this.gate.promise;
    const toolCalls = [
      { id: "call-1", type: "function" as const, function: { name: "wait", arguments: "{}" } },
      {
        id: "call-2",
        type: "function" as const,
        function: { name: "finish_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** 按执行次序取槽位：下标即名次，所以用它当断言里的「名次」。 */
function slotAt(order: ActionOrderState, position: number) {
  const slot = order.slots[position - 1];
  if (!slot) {
    throw new Error(`顺位没有名次 ${position}`);
  }
  return slot;
}

function firstSlot(order: ActionOrderState) {
  return slotAt(order, 1);
}

describe("快照与账", () => {
  const slot = (index: number) => ({
    actorId: `actor-${index}`,
    actorName: `甲${index}`,
    stats: { ...EMPTY_STATS, agility: 1 },
  });

  const oneLane = (slots: ReturnType<typeof slot>[]) => lanesOf({ strategy: "line", slots });

  it("下一个是快照里第一个还没走过账的槽位", () => {
    const slots = [slot(1), slot(2), slot(3)];
    const nextId = (acted: string[]) =>
      nextSlotsOf(oneLane(slots), { acted: new Set(acted) })[0]?.slot.actorId;
    expect(nextId([])).toBe("actor-1");
    // 次序是快照给的，不是补落后的那个——直线没有公平算法。
    expect(nextId(["actor-1", "actor-3"])).toBe("actor-2");
    // 死者也轮到：不看 alive，客户端读到 alive=false 就记一个空回合。
    expect(nextId(["actor-1"])).toBe("actor-2");
    expect(
      nextSlotsOf(oneLane(slots), { acted: new Set(["actor-1", "actor-2", "actor-3"]) }),
    ).toEqual([]);
    expect(nextSlotsOf(oneLane([]), { acted: new Set() })).toEqual([]);
  });

  it("分车道：每条车道各出一个人，走完的车道不出人", () => {
    const lanes = lanesOf({
      strategy: "lanes",
      lanes: [
        { stageId: "stage-a", stageName: "甲台", slots: [slot(1), slot(3)] },
        { stageId: "stage-b", stageName: "乙台", slots: [slot(2)] },
      ],
    });
    expect(
      nextSlotsOf(lanes, { acted: new Set() }).map((next) => [next.laneId, next.slot.actorId]),
    ).toEqual([
      ["stage-a", "actor-1"],
      ["stage-b", "actor-2"],
    ]);
    // 车道之间互不影响：乙台走完就空着，甲台照旧轮到第二个。
    expect(
      nextSlotsOf(lanes, { acted: new Set(["actor-1", "actor-2"]) }).map((next) => [
        next.laneId,
        next.slot.actorId,
      ]),
    ).toEqual([["stage-a", "actor-3"]]);
  });

  it("每个槽位都走过才算该收尾；world 收过就不再欠", () => {
    const slots = [slot(1), slot(2)];
    const empty = foldTurns([]);
    expect(worldPendingOf({ status: "active", slots, facts: empty })).toBe(false);

    const half = foldTurns([
      { kind: "actor", subjectId: "actor-1", subjectName: "甲1", stageId: null },
    ]);
    expect(worldPendingOf({ status: "active", slots, facts: half })).toBe(false);

    // 空回合（含死者的）也算走过：收尾判断不再按生死筛一遍。
    const done = foldTurns([
      { kind: "actor", subjectId: "actor-1", subjectName: "甲1", stageId: null },
      { kind: "pass", subjectId: "actor-2", subjectName: "甲2", stageId: null },
    ]);
    expect(worldPendingOf({ status: "active", slots, facts: done })).toBe(true);
    // 收过尾就不再欠；快照为空时也不收（那是收工，由调用方决定）。
    expect(
      worldPendingOf({
        status: "active",
        slots,
        facts: foldTurns([
          { kind: "actor", subjectId: "actor-1", subjectName: "甲1", stageId: null },
          { kind: "world", subjectId: "world", subjectName: "世界", stageId: null },
        ]),
      }),
    ).toBe(false);
    expect(worldPendingOf({ status: "active", slots: [], facts: done })).toBe(false);
    expect(worldPendingOf({ status: "completed", slots, facts: done })).toBe(false);
  });

  it("折账：走过、空过、舞台推过几次、world 收过没有", () => {
    const facts = foldTurns([
      { kind: "actor", subjectId: "a", subjectName: "甲", stageId: "s1" },
      { kind: "stage", subjectId: "s1", subjectName: "门厅", stageId: "s1" },
      { kind: "stage", subjectId: "s1", subjectName: "门厅", stageId: "s1" },
      { kind: "pass", subjectId: "b", subjectName: "乙", stageId: null },
      { kind: "world", subjectId: "world", subjectName: "世界", stageId: null },
    ]);
    expect([...facts.acted].sort()).toEqual(["a", "b"]);
    expect([...facts.empty]).toEqual(["b"]);
    expect(facts.stages).toEqual([{ stageId: "s1", name: "门厅", turns: 2 }]);
    expect(facts.world).toBe(true);
  });
});

describe.skipIf(!testDatabaseUrl)("action order", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  async function freshGame(name: string) {
    const created = await createGameWithoutSeat(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: TEST_WORLD,
    });
    return created.game.slug;
  }

  it("开一条：活人按敏捷排成一条直线，谁都没走过", async () => {
    const game = await freshGame("行动顺位用例局");

    const { order } = await createActionOrderOp(handle.db, game);
    expect(order.strategy).toBe("line");
    expect(order.status).toBe("active");
    expect(order.completedAt).toBeNull();
    expect(order.slots).toHaveLength(3);
    expect(order.slots.every((slot) => !slot.acted && !slot.empty)).toBe(true);
    expect(order.worldPending).toBe(false);
    expect(order.stages).toEqual([]);

    // 敏捷降序：只断言单调性，具体数值归 TEST_WORLD 内容。
    const agilities = order.slots.map((slot) => slot.agility);
    expect(agilities).toEqual([...agilities].sort((left, right) => right - left));

    // 世界版本一并给出，客户端拿它去比对。
    expect(order.gameVersion).toBe((await getGameMeta(handle.db, game)).version);
    expect(order.nextActors[0]).toEqual({
      actorId: firstSlot(order).actorId,
      actorName: firstSlot(order).actorName,
      control: "agent",
      alive: true,
      laneId: null,
    });
    // 生死与执行方是读出时的当下事实：刚开的顺位人人活着、都归 agent。
    expect(order.slots.every((slot) => slot.alive && slot.control === "agent")).toBe(true);

    // 进行中的那条就是 current；按 id 读回同一条。
    expect((await readActionOrderOp(handle.db, game)).order?.id).toBe(order.id);
    expect((await readActionOrderOp(handle.db, game, order.id)).order).toEqual(order);
  });

  it("排序读本局规则快照：关掉敏捷口径后按实体序号，而不是模块默认", async () => {
    const game = await freshGame("行动顺位规则快照局");
    const meta = await getGameMeta(handle.db, game);
    const roster = allActors(await getGameStateSlice(handle.db, game)).map(({ actor }) => actor);
    // 让敏捷最高的那个不是序号最小的：两种口径给出不同的第一名，断言才有判别力。
    const last = roster.reduce((left, right) => (left.seq > right.seq ? left : right));
    await handle.db
      .update(actors)
      .set({ stats: { ...last.stats, agility: 99 } })
      .where(eq(actors.id, last.id));
    await handle.db
      .update(worlds)
      .set({ gameplayRules: ORDER_OFF })
      .where(eq(worlds.gameId, meta.id));

    const { order } = await createActionOrderOp(handle.db, game);
    // 关掉敏捷口径之后，先后只由实体序号兜底；快照仍记真实敏捷。
    expect(order.slots.map((slot) => slot.actorId)).toEqual(
      [...roster].sort((left, right) => left.seq - right.seq).map((actor) => actor.id),
    );
    expect(order.slots.find((slot) => slot.actorId === last.id)?.agility).toBe(99);
  });

  it("分车道：每个舞台一条线，名单每条车道各一个，走完的不挡没走完的", async () => {
    const game = await freshGame("行动顺位车道局");
    const { order } = await createActionOrderOp(handle.db, game, "lanes");
    expect(order.strategy).toBe("lanes");
    expect(order.slots).toHaveLength(3);

    // 舞台就是车道：同一舞台的人在同一条线上，线内仍按敏捷降序。
    const lanes = new Map<string, typeof order.slots>();
    for (const slot of order.slots) {
      const laneId = slot.laneId ?? "(无车道)";
      lanes.set(laneId, [...(lanes.get(laneId) ?? []), slot]);
    }
    expect(lanes.size).toBe(2);
    expect([...lanes.values()].map((lane) => lane.length).sort()).toEqual([1, 2]);
    for (const lane of lanes.values()) {
      const agilities = lane.map((slot) => slot.agility);
      expect(agilities).toEqual([...agilities].sort((left, right) => right - left));
    }

    // 名单：每条车道一个，互不相干。
    expect(order.nextActors).toHaveLength(lanes.size);
    expect(new Set(order.nextActors.map((next) => next.laneId))).toEqual(new Set(lanes.keys()));
    for (const next of order.nextActors) {
      expect(lanes.get(next.laneId as string)?.[0]?.actorId).toBe(next.actorId);
    }

    // 走完只有一个人的那条车道：它空出来，另一条车道照旧有下一个，不必等谁。
    const single = order.nextActors.find((next) => lanes.get(next.laneId as string)?.length === 1);
    expect(single).toBeDefined();
    await passTurn(handle.db, game, { actors: [single?.actorName ?? ""] });
    const after = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(after.nextActors).toHaveLength(1);
    expect(after.nextActors[0]?.laneId).not.toBe(single?.laneId);
    expect(after.worldPending).toBe(false);

    // 每条车道的槽位都走过才算这一遍走完——与直线是同一句话。
    await passTurn(handle.db, game, { actors: [after.nextActors[0]?.actorName ?? ""] });
    const rest = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    await passTurn(handle.db, game, { actors: [rest.nextActors[0]?.actorName ?? ""] });
    const done = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(done.nextActors).toEqual([]);
    expect(done.worldPending).toBe(true);
  });

  it("走过一个人在账上留一行，下一个跟着往右移", async () => {
    const game = await freshGame("行动顺位候选局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);

    await advanceAgentTurns(
      handle.db,
      game,
      { actors: [lead.actorName] },
      { service: new WaitService(), inferenceService: new WaitService() },
    );
    const after = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(slotAt(after, 1).acted).toBe(true);
    expect(after.nextActors[0]?.actorId).toBe(slotAt(order, 2).actorId);

    // 名次 2 的人死掉后仍然占着这一格：轮到他也是一回合，只是要记空回合。
    await handle.db
      .update(actors)
      .set({ hp: 0 })
      .where(eq(actors.id, slotAt(order, 2).actorId));
    const shrunk = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(shrunk.nextActors[0]?.actorId).toBe(slotAt(order, 2).actorId);
    expect(shrunk.nextActors[0]?.alive).toBe(false);
    expect(slotAt(shrunk, 2).alive).toBe(false);

    // 替他记一个空回合：时间照走一格，格子被勾掉，下一个才是名次 3。
    await passTurn(handle.db, game, { actors: [slotAt(order, 2).actorName] });
    const passed = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(slotAt(passed, 2).empty).toBe(true);
    expect(passed.nextActors[0]?.actorId).toBe(slotAt(order, 3).actorId);
  });

  it("玩家接管不改变次序，只改变谁执行；玩家提交的动作也是标准回合", async () => {
    const game = await freshGame("行动顺位玩家局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);

    await takeControlOp(handle.db, game, lead.actorName);
    const taken = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    // 接管不把人从快照里摘出去——只是这一回合改由客户端直接提交动作。
    expect(slotAt(taken, 1).control).toBe("player");
    expect(taken.nextActors[0]).toEqual({
      actorId: lead.actorId,
      actorName: lead.actorName,
      control: "player",
      alive: true,
      laneId: null,
    });

    // 玩家直接提交一个动作：同一条落账路径，同一种账。
    await submitPlayerAction(
      handle.db,
      game,
      lead.actorName,
      { actions: [{ kind: "wait" }] },
      { service: new WaitService(), inferenceService: new WaitService() },
    );

    const after = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(slotAt(after, 1).acted).toBe(true);
    expect(slotAt(after, 1).empty).toBe(false);
    expect(after.nextActors[0]?.actorId).toBe(slotAt(order, 2).actorId);
  });

  it("空回合也是一行账：跳过的那一位往下挪，不会堵住后面", async () => {
    const game = await freshGame("行动顺位空回合局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);

    expect(await passTurn(handle.db, game, { actors: [lead.actorName] })).toEqual({
      results: [{ actorName: lead.actorName, counted: true }],
    });

    const after = (await readActionOrderOp(handle.db, game)).order as ActionOrderState;
    expect(slotAt(after, 1).acted).toBe(true);
    expect(slotAt(after, 1).empty).toBe(true);
    expect(after.nextActors[0]?.actorId).toBe(slotAt(order, 2).actorId);
    // 空回合不写动作、也不写事件：它只记「轮到过他」。
    const gameId = (await getGameMeta(handle.db, game)).id;
    expect(await listGameMessages(handle.db, gameId)).toEqual([]);

    // 同一格重复记空回合直接拒绝：不再推进时钟。
    const beforeRepeat = (await getGameState(handle.db, game)).game.clock;
    await expect(passTurn(handle.db, game, { actors: [lead.actorName] })).rejects.toThrow(
      "已经走过当前顺位",
    );
    expect((await getGameState(handle.db, game)).game.clock).toBe(beforeRepeat);

    // 顺位已收尾时一律拒绝。
    await completeActionOrderOp(handle.db, game, order.id);
    await expect(passTurn(handle.db, game, { actors: [lead.actorName] })).rejects.toThrow(
      "没有进行中的行动顺位",
    );
  });

  it("一局只能有一条进行中的顺位；收尾后才能再开一条", async () => {
    const game = await freshGame("行动顺位单张局");
    const { order } = await createActionOrderOp(handle.db, game);
    await expect(createActionOrderOp(handle.db, game)).rejects.toThrow("已有进行中的行动顺位");

    const completed = await completeActionOrderOp(handle.db, game, order.id);
    expect(completed.order.status).toBe("completed");
    expect(completed.order.completedAt).not.toBeNull();
    // 完成是收敛：重复完成回同一行，且不重写完成时间。
    const again = await completeActionOrderOp(handle.db, game, order.id);
    expect(again.order.status).toBe("completed");
    expect(again.order.completedAt).toBe(completed.order.completedAt);

    // 完成后 current 是空的，账也不再记。
    expect((await readActionOrderOp(handle.db, game)).order).toBeNull();
    const gameId = (await getGameState(handle.db, game)).game.id;
    expect(await recordActorTurn(handle.db, gameId, firstSlot(order).actorId)).toBe(false);

    // 上一条已收尾，可以开下一条：快照重排，账从零开始。
    const next = await createActionOrderOp(handle.db, game);
    expect(next.order.id).not.toBe(order.id);
    expect(next.order.status).toBe("active");
    expect(next.order.slots.every((slot) => !slot.acted)).toBe(true);
  });

  it("视图过期直接拒：客户端必须重读后再推", async () => {
    const game = await freshGame("行动顺位视图局");
    const { order } = await createActionOrderOp(handle.db, game);
    const meta = await getGameMeta(handle.db, game);

    await expect(
      advanceAgentTurns(
        handle.db,
        game,
        { actors: [firstSlot(order).actorName], expectedVersion: meta.version + 1 },
        { service: new WaitService(), inferenceService: new WaitService() },
      ),
    ).rejects.toThrow("视图已过期");

    // 对得上就照常推进，账也照常记。
    await advanceAgentTurns(
      handle.db,
      game,
      { actors: [firstSlot(order).actorName], expectedVersion: meta.version },
      { service: new WaitService(), inferenceService: new WaitService() },
    );
    expect((await readActionOrderOp(handle.db, game)).order?.slots[0]?.acted).toBe(true);
  });

  it("同一 actor 并发推进：后来的那个被拒，前面的照常落账", async () => {
    const game = await freshGame("行动顺位并发局");
    const { order } = await createActionOrderOp(handle.db, game);
    const target = firstSlot(order).actorName;
    // 卡在服务里：第一发一直占着这个 actor，不用拿睡眠去赌时序。
    const slow = new BlockingService();
    const services = { service: slow, inferenceService: slow };

    const first = advanceAgentTurns(handle.db, game, { actors: [target] }, services);
    await slow.entered;
    await expect(
      advanceAgentTurns(handle.db, game, { actors: [target] }, services),
    ).rejects.toThrow("正在推进中");

    slow.release();
    await expect(first).resolves.toMatchObject({ results: [{ ok: true }] });
    expect((await readActionOrderOp(handle.db, game)).order?.slots[0]?.acted).toBe(true);
  });

  it("同一 actor 并发推进：玩家动作与点名推进共用一个位置", async () => {
    const game = await freshGame("行动顺位玩家并发局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);
    await takeControlOp(handle.db, game, lead.actorName);

    const slow = new BlockingService();
    const services = { service: slow, inferenceService: slow };
    // 脱下可见护甲会补一次外观推理：卡在服务里，这个 actor 就一直被占着。
    const first = submitPlayerAction(
      handle.db,
      game,
      lead.actorName,
      { actions: [{ kind: "unequip", slot: "armor" }] },
      services,
    );
    await slow.entered;

    await expect(
      submitPlayerAction(
        handle.db,
        game,
        lead.actorName,
        { actions: [{ kind: "wait" }] },
        services,
      ),
    ).rejects.toThrow("正在推进中");

    slow.release();
    await expect(first).resolves.toMatchObject({
      plan: { actions: [{ kind: "unequip" }] },
    });
    // 被拒的那一发没落账：账上只有一行。
    const rows = await handle.db
      .select()
      .from(actionOrderTurns)
      .where(eq(actionOrderTurns.orderId, order.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("actor");

    // 位置放开了，下一发照常；同一个人再走一次，账上再添一行。
    await expect(
      submitPlayerAction(
        handle.db,
        game,
        lead.actorName,
        { actions: [{ kind: "wait" }] },
        services,
      ),
    ).resolves.toBeDefined();
    expect(
      await handle.db.select().from(actionOrderTurns).where(eq(actionOrderTurns.orderId, order.id)),
    ).toHaveLength(2);
  });

  it("移除删行：账跟着级联，按 id 也读不回来", async () => {
    const game = await freshGame("行动顺位移除局");
    const { order } = await createActionOrderOp(handle.db, game);
    await passTurn(handle.db, game, { actors: [firstSlot(order).actorName] });

    await expect(removeActionOrderOp(handle.db, game, order.id)).resolves.toEqual({
      removed: order.id,
    });
    expect((await readActionOrderOp(handle.db, game, order.id)).order).toBeNull();
    expect(
      await handle.db.select().from(actionOrderTurns).where(eq(actionOrderTurns.orderId, order.id)),
    ).toEqual([]);
    await expect(completeActionOrderOp(handle.db, game, order.id)).rejects.toThrow("不存在");
  });

  it("没有进行中的顺位时推进照旧，不报错也不记账", async () => {
    const game = await freshGame("行动顺位空账局");
    const result = await advanceAgentTurns(
      handle.db,
      game,
      { actors: ["守烬人"] },
      { service: new WaitService(), inferenceService: new WaitService() },
    );
    expect(result.results).toHaveLength(1);
    expect((await readActionOrderOp(handle.db, game)).order).toBeNull();
  });

  it("推权：没人动手时运维能推，玩家一落账就归玩家；下一遍再放开", async () => {
    const game = await freshGame("推权局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);

    // 有席位但没人动手：运维能推。
    await takeControlOp(handle.db, game, lead.actorName);
    await expect(assertOperatorMayAdvance(handle.db, game)).resolves.toBeUndefined();

    // 空回合不算玩家动手。
    await passTurn(handle.db, game, { actors: [slotAt(order, 2).actorName] });
    await expect(assertOperatorMayAdvance(handle.db, game)).resolves.toBeUndefined();

    // 玩家落账：这一遍归玩家端。
    await submitPlayerAction(
      handle.db,
      game,
      lead.actorName,
      { actions: [{ kind: "wait" }] },
      { service: new WaitService(), inferenceService: new WaitService() },
    );
    await expect(assertOperatorMayAdvance(handle.db, game)).rejects.toThrow(/这一遍已有玩家推进/);

    // 收尾并开新的：账干净，运维又能推。
    await completeActionOrderOp(handle.db, game, order.id);
    await createActionOrderOp(handle.db, game);
    await expect(assertOperatorMayAdvance(handle.db, game)).resolves.toBeUndefined();
  });

  it("玩家动作也在过程轨迹里留推进对账，与回合同一条", async () => {
    const game = await freshGame("行动顺位对账局");
    const { order } = await createActionOrderOp(handle.db, game);
    const lead = firstSlot(order);
    await takeControlOp(handle.db, game, lead.actorName);

    // 测试环境默认不落盘：这一段显式打开，并换成临时目录。
    const dir = await mkdtemp(join(tmpdir(), "ai-trpg-dispatch-"));
    const previous = { dir: process.env.TRACE_DIR, enabled: process.env.TRACE_ENABLED };
    process.env.TRACE_DIR = dir;
    process.env.TRACE_ENABLED = "1";
    try {
      await submitPlayerAction(
        handle.db,
        game,
        lead.actorName,
        { actions: [{ kind: "wait" }] },
        { service: new WaitService(), inferenceService: new WaitService() },
      );

      const files = (await readdir(join(dir, game))).filter((file) => file.endsWith(".jsonl"));
      const events = (
        await Promise.all(
          files.map(async (file) =>
            (
              await readFile(join(dir, game, file), "utf8")
            )
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line)),
          ),
        )
      ).flat();

      const started = events.find((event) => event.event === "turn_start");
      const dispatch = events.find((event) => event.event === "dispatch");
      // 对账挂在同一个回合上：同一个 turnId，不是一条孤立记录。
      expect(dispatch).toMatchObject({
        turnId: started?.turnId,
        turnKind: "player",
        actorId: lead.actorId,
        orderId: order.id,
        expectedPosition: 1,
        actualPosition: 1,
        followed: true,
      });
    } finally {
      process.env.TRACE_DIR = previous.dir;
      process.env.TRACE_ENABLED = previous.enabled;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { TURN_LIMITS } from "../src/game/actions/actor/turn-limits";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { loadAgentMemory } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { playerTurnSchema } from "../src/game/player/request";
import { submitPlayerTurn } from "../src/game/player/turn";
import { submitIdentityCognition, submitRouteCognition } from "../src/game-ops/cognition";
import { DEVELOPER_USER } from "../src/identity";
import { actorItemSeq } from "./item-seq";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const SPARE_CLOAK = {
  key: "spare-cloak",
  name: "备用斗篷",
  look: "一件用来验证换装动作的旧斗篷。",
  kind: "armor" as const,
  count: 1,
  stats: { block: 1 },
};

const WORLD = {
  ...TEST_WORLD,
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "守烬人" ? { ...actor, items: [...actor.items, SPARE_CLOAK] } : actor,
  ),
};

async function newGame(handle: DatabaseHandle, name: string): Promise<string> {
  const created = await createGame(handle.db, {
    username: DEVELOPER_USER.username,
    name,
    world: WORLD,
  });
  await takeActorControl(handle.db, created.game.slug, "守烬人");
  return created.game.slug;
}

async function clockOf(handle: DatabaseHandle, slug: string): Promise<number> {
  return (await getGameState(handle.db, slug)).game.turnClock;
}

/** 记忆里某一类消息的原文。 */
async function remembered(
  handle: DatabaseHandle,
  slug: string,
  actorName: string,
  kind: string,
): Promise<string[]> {
  const state = await getGameState(handle.db, slug);
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.name === actorName);
  if (!actor) {
    throw new Error(`缺少 actor: ${actorName}`);
  }
  const memory = await loadAgentMemory(handle.db, state.game.id, "actor", actor.id);
  return (memory?.messages ?? [])
    .filter((message) => (message.metadata as { kind?: string }).kind === kind)
    .map((message) => message.content);
}

describe("player turn request", () => {
  it("玩家回合只收动作；空请求与只带认知的请求都被拒", () => {
    expect(playerTurnSchema.safeParse({}).success).toBe(false);
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "say", target: "提灯修士", message: "是我" }],
      }).success,
    ).toBe(true);
    expect(
      playerTurnSchema.safeParse({
        actions: [
          { kind: "say", target: "提灯修士", message: "是我", tags: [" 盘问 ", "戒备"] },
          { kind: "announce", message: "都别动", tags: [] },
        ],
      }).success,
    ).toBe(true);
    expect(
      playerTurnSchema.safeParse({ identities: [{ target: "提灯修士", name: "灯下人" }] }).success,
    ).toBe(false);
    expect(playerTurnSchema.safeParse({ routes: [{ to: "断钟中殿" }] }).success).toBe(false);
  });

  it("横扫按列表收目标：名字与签名序号二选一，至少一个", () => {
    const cleave = (fields: Record<string, unknown>) =>
      playerTurnSchema.safeParse({ actions: [{ kind: "cleave", ...fields }] }).success;
    expect(cleave({ targets: ["提灯修士", "缄默抄经人"] })).toBe(true);
    expect(cleave({ targetSignatureSeqs: [1, 2] })).toBe(true);
    expect(cleave({ targets: ["提灯修士"] })).toBe(true);
    // 两种写法只能给一种，且不能为空列表。
    expect(cleave({})).toBe(false);
    expect(cleave({ targets: [] })).toBe(false);
    expect(cleave({ targets: ["提灯修士"], targetSignatureSeqs: [1] })).toBe(false);
  });

  it("动作列表：对话段与动作段各自成立，动作只有列表一种写法", () => {
    const announce = (message: string) => ({ kind: "announce" as const, message });

    // 位置类动作 + 4 句对话同车：一个回合。
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "wait" }, announce("一"), announce("二"), announce("三"), announce("四")],
      }).success,
    ).toBe(true);

    // 对话合计 5 句：超额度。
    const tooManyDialogues = Array.from({ length: TURN_LIMITS.dialogue + 1 }, (_, index) =>
      announce(`第 ${index + 1} 句`),
    );
    const dialogues = playerTurnSchema.safeParse({ actions: tooManyDialogues });
    expect(dialogues.success).toBe(false);
    expect(dialogues.error?.issues[0]?.message).toContain(
      `本回合最多 ${TURN_LIMITS.dialogue} 句对话`,
    );

    // 动作段跨类：位置 + 自身互斥。
    const mixed = playerTurnSchema.safeParse({
      actions: [{ kind: "wait" }, { kind: "hide" }],
    });
    expect(mixed.success).toBe(false);
    expect(mixed.error?.issues[0]?.message).toContain("动作段只能取自身、换装、对外、位置中的一类");

    // 同类超过一个动作（换装除外）。
    const repeated = playerTurnSchema.safeParse({
      actions: [{ kind: "wait" }, { kind: "wait" }],
    });
    expect(repeated.success).toBe(false);
    expect(repeated.error?.issues[0]?.message).toContain(
      `本回合位置类最多 ${TURN_LIMITS.position} 个动作`,
    );

    // 动作只有列表一种写法：裸动作是空回合。
    expect(
      playerTurnSchema.safeParse({
        kind: "wait",
      }).success,
    ).toBe(false);

    // 换装是独立动作段类别：同回合可多条穿脱，并与 4 句对话同车。
    expect(
      playerTurnSchema.safeParse({
        actions: [
          { kind: "equip", item: 2 },
          { kind: "unequip", item: 3 },
          announce("一"),
          announce("二"),
          announce("三"),
          announce("四"),
        ],
      }).success,
    ).toBe(true);
    // 换装组再夹一个别的动作段类别：互斥拒绝。
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "equip", item: 1 }, { kind: "wait" }],
      }).success,
    ).toBe(false);
  });
});

describe.skipIf(!testDatabaseUrl)("player cognition", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await resetDomainData(handle.db);
    await handle.pool.end();
  });

  it("认知直接写入：不推时刻、不记回合、不走动作", async () => {
    const slug = await newGame(handle, "直接认知测试局");
    const before = await clockOf(handle, slug);

    const named = await submitIdentityCognition(handle.db, slug, "守烬人", {
      identities: [{ target: "提灯修士", name: "灯下人" }],
    });
    expect(named.identities).toEqual([
      { targetSignatureSeq: expect.any(Number), name: "灯下人", text: expect.any(String) },
    ]);
    expect(await remembered(handle, slug, "守烬人", MEMORY_KINDS.identityUpdate)).toHaveLength(1);

    const recalled = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ from: "灰烬门廊", to: "断钟中殿" }],
    });
    expect(recalled.routes).toEqual([
      {
        ok: true,
        text: expect.stringContaining("从灰烬门廊到断钟中殿"),
        fromStageId: expect.any(String),
        toStageId: expect.any(String),
      },
    ]);
    expect(await remembered(handle, slug, "守烬人", MEMORY_KINDS.routeRecall)).toHaveLength(1);
    expect(await clockOf(handle, slug)).toBe(before);
  });

  it("一批改名与路线的结论一次返回", async () => {
    const slug = await newGame(handle, "批量认知测试局");
    const named = await submitIdentityCognition(handle.db, slug, "守烬人", {
      identities: [
        { target: "提灯修士", name: "灯下人" },
        { target: "缄默抄经人", name: "抄经人" },
      ],
    });
    expect(named.identities).toHaveLength(2);

    const recalled = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ to: "断钟中殿" }, { from: "灰烬门廊", to: "断钟中殿" }],
    });
    expect(recalled.routes.every((route) => route.ok)).toBe(true);
    expect(recalled.routes).toHaveLength(2);
  });

  it("寻路失败也是认知结论，直接返回 200 并写入记忆", async () => {
    const slug = await newGame(handle, "寻路失败测试局");
    const before = await clockOf(handle, slug);

    const recalled = await submitRouteCognition(handle.db, slug, "守烬人", {
      routes: [{ to: "根本没有这个地方" }],
    });
    expect(recalled.routes).toEqual([
      { ok: false, text: expect.stringContaining("无法寻路：没有叫「根本没有这个地方」的舞台") },
    ]);
    expect(await remembered(handle, slug, "守烬人", MEMORY_KINDS.routeFailed)).toHaveLength(1);
    expect(await clockOf(handle, slug)).toBe(before);
  });

  it("不存在的目标序号被拒：与模型计划入口同一句话", async () => {
    const slug = await newGame(handle, "序号不存在测试局");
    await expect(
      submitIdentityCognition(handle.db, slug, "守烬人", {
        identities: [{ targetSignatureSeq: 9999, name: "谁" }],
      }),
    ).rejects.toThrow("世界内没有这个目标序号: 9999");
  });

  it("一次提交的认知条数有上限：满额放行、超额拒绝", async () => {
    const slug = await newGame(handle, "认知条数上限测试局");
    const atLimit = Array.from({ length: TURN_LIMITS.cognition }, (_, index) => ({
      to: `没有这个地方${index}`,
    }));

    const full = await submitRouteCognition(handle.db, slug, "守烬人", { routes: atLimit });
    expect(full.routes).toHaveLength(TURN_LIMITS.cognition);

    await expect(
      submitRouteCognition(handle.db, slug, "守烬人", {
        routes: [...atLimit, { to: "多出来的一条" }],
      }),
    ).rejects.toThrow(`一次最多 ${TURN_LIMITS.cognition} 条认知`);
  });

  it("动作回合照旧：换装走普通动作", async () => {
    const slug = await newGame(handle, "动作回合测试局");
    const result = await submitPlayerTurn(handle.db, slug, "守烬人", {
      actions: [
        {
          kind: "equip",
          item: await actorItemSeq(handle.db, slug, "守烬人", "备用斗篷"),
        },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.plan?.actions.map((action) => action.kind)).toEqual(["equip"]);
  });
});

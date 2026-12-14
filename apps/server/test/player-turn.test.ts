import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  createGame,
  getGameState,
  loadAgentMemory,
  submitPlayerTurn,
  takeActorControl,
} from "../src/game";
import {
  MAX_COGNITION_PER_TURN,
  MAX_DIALOGUE_ACTIONS_PER_TURN,
  MAX_NON_DIALOGUE_ACTIONS_PER_TURN,
} from "../src/game/kernel/limits";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { playerTurnSchema } from "../src/game/player/request";
import { DEMO_USER } from "../src/identity";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

async function newGame(handle: DatabaseHandle, name: string): Promise<string> {
  const created = await createGame(handle.db, {
    username: DEMO_USER.username,
    name,
    world: BELL_MONASTERY_WORLD,
  });
  await takeActorControl(handle.db, created.game.slug, "无名者");
  // 认知的目标得在同一个舞台：先把无名者挪到墓园。
  await submitPlayerTurn(handle.db, created.game.slug, "无名者", {
    actions: [{ kind: "move", to: "墓园", fromAnchor: "棺盖" }],
  });
  return created.game.slug;
}

async function clockOf(handle: DatabaseHandle, slug: string): Promise<number> {
  return (await getGameState(handle.db, slug)).game.clock;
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
  it("动作与认知可以同车，空请求被拒", () => {
    expect(playerTurnSchema.safeParse({}).success).toBe(false);
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "say", target: "奥德里克", message: "是我" }],
        identities: [{ target: "奥德里克", name: "掘墓人" }],
        routes: [{ to: "地窖" }],
      }).success,
    ).toBe(true);
    expect(
      playerTurnSchema.safeParse({ identities: [{ target: "奥德里克", name: "掘墓人" }] }).success,
    ).toBe(true);
  });

  it("动作列表：两类额度各自成立，动作只有列表一种写法", () => {
    const announce = (message: string) => ({ kind: "announce" as const, message });

    // 1 个非对话动作 + 4 句对话同车：一个回合。
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "wait" }, announce("一"), announce("二"), announce("三"), announce("四")],
      }).success,
    ).toBe(true);

    // 对话合计 5 句：超额度。
    const tooManyDialogues = Array.from({ length: MAX_DIALOGUE_ACTIONS_PER_TURN + 1 }, (_, index) =>
      announce(`第 ${index + 1} 句`),
    );
    const dialogues = playerTurnSchema.safeParse({ actions: tooManyDialogues });
    expect(dialogues.success).toBe(false);
    expect(dialogues.error?.issues[0]?.message).toContain(
      `本轮最多 ${MAX_DIALOGUE_ACTIONS_PER_TURN} 句对话`,
    );

    // 两个非对话动作：超额度。
    const others = playerTurnSchema.safeParse({
      actions: [{ kind: "wait" }, { kind: "hide" }],
    });
    expect(others.success).toBe(false);
    expect(others.error?.issues[0]?.message).toContain(
      `本轮最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个非对话动作`,
    );

    // 动作只有列表一种写法：裸动作是空回合。
    expect(
      playerTurnSchema.safeParse({
        kind: "wait",
      }).success,
    ).toBe(false);

    // 换装是普通动作：与认知、对话同车合法；同一计划里的穿与脱合占一个非对话名额。
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "equip", item: "撬弯的棺钉" }, announce("一")],
        identities: [{ target: "奥德里克", name: "掘墓人" }],
      }).success,
    ).toBe(true);
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "equip", item: "撬弯的棺钉" }],
        identities: [{ target: "奥德里克", name: "掘墓人" }],
      }).success,
    ).toBe(true);
    expect(
      playerTurnSchema.safeParse({
        actions: [
          { kind: "equip", item: "裂齿短刃" },
          { kind: "unequip", item: "旧羊毛斗篷" },
        ],
      }).success,
    ).toBe(true);
    // 换装组再夹一个别的非对话动作，仍然超额。
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "equip", item: "撬弯的棺钉" }, { kind: "wait" }],
      }).success,
    ).toBe(false);
  });

  it("换装与认知同车在契约层就成立，额度只按非对话动作组算", () => {
    const wear = { kind: "equip", item: "撬弯的棺钉" } as const;
    const identities = [{ target: "奥德里克", name: "掘墓人" }];

    expect(playerTurnSchema.safeParse({ actions: [wear], identities }).success).toBe(true);
    expect(playerTurnSchema.safeParse({ actions: [wear], routes: [{ to: "地窖" }] }).success).toBe(
      true,
    );
    expect(playerTurnSchema.safeParse({ actions: [wear] }).success).toBe(true);
    expect(
      playerTurnSchema.safeParse({
        actions: [{ kind: "say", target: "奥德里克", message: "是我" }],
        identities,
      }).success,
    ).toBe(true);
  });
});

describe.skipIf(!testDatabaseUrl)("player turn", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await resetDomainData(handle.db);
    await handle.pool.end();
  });

  it("一条动作带一批认知：时钟只走一格", async () => {
    const slug = await newGame(handle, "动作搭车认知测试局");
    const before = await clockOf(handle, slug);

    const turn = await submitPlayerTurn(handle.db, slug, "无名者", {
      actions: [{ kind: "move", to: "地窖", fromAnchor: "地窖石阶" }],
      identities: [{ target: "奥德里克", name: "掘墓人" }],
      routes: [{ to: "焚尸房" }],
    });

    expect(turn.ok).toBe(true);
    expect(turn.plan?.actions.map((action) => action.kind)).toEqual(["move"]);
    expect(turn.plan?.identities).toHaveLength(1);
    expect(turn.plan?.routes).toHaveLength(1);
    expect(await clockOf(handle, slug)).toBe(before + 1);

    // 动作、改名、路线都落了账：三者各写自己的记忆。
    expect(
      (await remembered(handle, slug, "无名者", MEMORY_KINDS.actionFeedback)).at(-1),
    ).toContain("地窖");
    expect(await remembered(handle, slug, "无名者", MEMORY_KINDS.identityUpdate)).toHaveLength(1);
    expect(await remembered(handle, slug, "无名者", MEMORY_KINDS.routeRecall)).toHaveLength(1);
  });

  it("一批改名与路线可以一次提交", async () => {
    const slug = await newGame(handle, "批量认知测试局");
    const before = await clockOf(handle, slug);

    const turn = await submitPlayerTurn(handle.db, slug, "无名者", {
      identities: [
        { target: "奥德里克", name: "掘墓人" },
        { target: "小狗“煤渣”", name: "黑狗" },
      ],
      routes: [{ to: "地窖" }, { from: "棺材", to: "焚尸房" }],
    });

    expect(turn.ok).toBe(true);
    expect(turn.plan?.identities).toHaveLength(2);
    expect(turn.plan?.routes).toHaveLength(2);
    expect(turn.needsStage).toBe(false);
    // 只有认知也是一个回合：时钟走一格。
    expect(await clockOf(handle, slug)).toBe(before + 1);
  });

  it("寻路失败也随回合记进认知，不是整份拒绝", async () => {
    const slug = await newGame(handle, "搭车寻路失败测试局");

    const turn = await submitPlayerTurn(handle.db, slug, "无名者", {
      actions: [{ kind: "wait" }],
      routes: [{ to: "根本没有这个地方" }],
    });

    expect(turn.ok).toBe(true);
    expect(turn.plan?.actions.map((action) => action.kind)).toEqual(["wait"]);
    expect(turn.plan?.routeFailures).toHaveLength(1);
    expect(await remembered(handle, slug, "无名者", MEMORY_KINDS.routeFailed)).toHaveLength(1);
  });

  it("不存在的编号：玩家入口与计划入口同一句话", async () => {
    const slug = await newGame(handle, "编号不存在测试局");

    await expect(
      submitPlayerTurn(handle.db, slug, "无名者", {
        identities: [{ target: "#9999", name: "谁" }],
      }),
    ).rejects.toThrow("世界内没有这个编号: #9999");
  });

  it("认知条数有上限：满额放行、超额整份拒绝", async () => {
    const slug = await newGame(handle, "认知条数上限测试局");
    // 用地名触发「寻路失败」：它同样是一条认知，不经过玩家侧的引用解析。
    const atLimit = Array.from({ length: MAX_COGNITION_PER_TURN }, (_, index) => ({
      to: `没有这个地方${index}`,
    }));

    const full = await submitPlayerTurn(handle.db, slug, "无名者", { routes: atLimit });
    expect(full.ok).toBe(true);
    expect(full.plan?.routeFailures).toHaveLength(MAX_COGNITION_PER_TURN);

    await expect(
      submitPlayerTurn(handle.db, slug, "无名者", {
        routes: [...atLimit, { to: "多出来的一条" }],
      }),
    ).rejects.toThrow(`本轮最多 ${MAX_COGNITION_PER_TURN} 条认知`);
  });

  it("换装与认知同车：换装就是普通回合动作", async () => {
    const slug = await newGame(handle, "换装搭车认知测试局");

    const result = await submitPlayerTurn(handle.db, slug, "无名者", {
      actions: [{ kind: "equip", item: "撬弯的棺钉" }],
      identities: [{ target: "奥德里克", name: "掘墓人" }],
    });
    expect(result.ok).toBe(true);
    expect(result.plan?.actions[0]).toMatchObject({ kind: "equip", itemNames: ["撬弯的棺钉"] });
    expect(result.plan?.identities).toHaveLength(1);
  });
});

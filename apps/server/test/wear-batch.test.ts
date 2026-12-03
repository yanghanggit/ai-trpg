import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import {
  createGame,
  getGameMemories,
  getGameState,
  playerWear,
  recordTurnTaken,
  takeActorControl,
} from "../src/game";
import {
  createActionOrderOp,
  readActionOrderOp,
  readEquipmentPreview,
  submitPlayerAction,
} from "../src/game-ops";
import { DEMO_USER } from "../src/identity";
import { ChatCompletionResult, type ChatCompletionService } from "../src/llm";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 批量换装：玩家席位（`isDefaultPlayer`）的试衣间。
 *
 * 两个入口一句话分工——`preview` 只回答「如果这样穿会怎样」（不写库、不算回合），
 * `wear` 把整份布局提交成**一个回合**（时钟 +1、顺位 +1、外观重算一次）。
 * 单件 `equip` / `unequip` 仍是 NPC 的路，本文不覆盖（见 `equipment.test.ts`）。
 */
describe.skipIf(!testDatabaseUrl)("批量换装", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  async function newGame(name: string, world: unknown = BELL_MONASTERY_WORLD) {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: world as never,
    });
    return created.game.slug;
  }

  async function stateOf(slug: string) {
    return getGameState(handle.db, slug);
  }

  /** 把顺位推到某个人头上：网页上是点播放键，这里直接记别人的回合。 */
  async function advanceTo(slug: string, actorName: string) {
    const state = await stateOf(slug);
    for (let hop = 0; hop < 16; hop += 1) {
      const order = (await readActionOrderOp(handle.db, slug)).order;
      const next = order?.nextActor ?? null;
      if (next === null || next.actorName === actorName) {
        return;
      }
      await recordTurnTaken(handle.db, state.game.id, next.actorId);
    }
    throw new Error(`顺位推不到 ${actorName}`);
  }

  async function actorNamed(slug: string, name: string) {
    const state = await stateOf(slug);
    return state.world.stages.flatMap((stage) => stage.actors).find((actor) => actor.name === name);
  }

  it("预览只回答「如果」：读数与动作跟着变，库、事件与外观都不动", async () => {
    const slug = await newGame("批量换装预览测试局");
    await takeActorControl(handle.db, slug, "无名者");
    const before = await stateOf(slug);
    const nameless = await actorNamed(slug, "无名者");
    const beforeMemory = await getGameMemories(handle.db, before.game.id);

    // 无名者开局穿着裹尸布（护甲）与断链（饰品），武器槽空着。
    const { preview } = await readEquipmentPreview(handle.db, slug, "无名者", {
      armor: "发黄的裹尸布",
      accessory: "颈上的断链",
      weapon: "撬弯的棺钉",
    });

    // 换上武器：可用动作里立刻有挥击，来源指向那件武器。
    expect(preview.actions.map((action) => action.kind)).toContain("strike");
    expect(preview.actions.find((action) => action.kind === "strike")?.source).toEqual({
      kind: "slot",
      slot: "weapon",
      item: "撬弯的棺钉",
    });
    // 读数与 `wornSlot` 按目标布局给：棺钉 2 点伤害加在力量 12 上，格挡来自裹尸布。
    const nail = preview.items.find((item) => item.name === "撬弯的棺钉");
    expect(nail?.wornSlot).toEqual({ key: "weapon", label: "武器" });
    expect(preview.finals).toEqual([
      { key: "damage", label: "伤害", value: 14 },
      { key: "block", label: "格挡", value: 2 },
    ]);
    expect(preview.items.find((item) => item.name === "发黄的裹尸布")?.wornSlot?.key).toBe("armor");
    expect(preview.unchanged).toBe(false);

    // 什么都没写：穿戴索引、事件流、装备里的道具都没变。
    const after = await stateOf(slug);
    const afterNameless = await actorNamed(slug, "无名者");
    expect(afterNameless?.equipment).toEqual(nameless?.equipment);
    expect(after.messages).toHaveLength(before.messages.length);
    expect(afterNameless?.appearance.text).toBe(nameless?.appearance.text);
    // 记忆也不动：预览不是一次行动。
    const afterMemory = await getGameMemories(handle.db, after.game.id);
    expect(afterMemory).toEqual(beforeMemory);

    // 目标布局与当前穿戴一致时，预览自己说「没什么可提交」。
    const same = await readEquipmentPreview(handle.db, slug, "无名者", {
      armor: "发黄的裹尸布",
      accessory: "颈上的断链",
    });
    expect(same.preview.unchanged).toBe(true);
  });

  it("预览只对玩家角色开放，且整份校验", async () => {
    const slug = await newGame("批量换装预览权限测试局");
    await takeActorControl(handle.db, slug, "奥德里克");
    await expect(
      readEquipmentPreview(handle.db, slug, "奥德里克", { armor: "补丁斗篷" }),
    ).rejects.toThrow("批量换装只对默认玩家开放");

    await takeActorControl(handle.db, slug, "无名者");
    // 不在自己身上。
    await expect(
      readEquipmentPreview(handle.db, slug, "无名者", { weapon: "掘墓人的铁锹" }),
    ).rejects.toThrow("身上没有这件道具");
    // 大类与槽不匹配。
    await expect(
      readEquipmentPreview(handle.db, slug, "无名者", { weapon: "发黄的裹尸布" }),
    ).rejects.toThrow("不能放进武器槽");
  });

  it("提交整份布局：一个回合、逐件事件、一条记忆、一次外观推理", async () => {
    const slug = await newGame("批量换装提交测试局");
    await takeActorControl(handle.db, slug, "无名者");
    const { order } = await createActionOrderOp(handle.db, slug);
    // 顺位门：换装只在自己的回合里做，先把回合推到主角头上。
    await advanceTo(slug, "无名者");
    const appearance = new CountingAppearanceService("裹尸布收进背包，腰间别着撬弯的棺钉。");

    // 走路由那一层的入口：回合计数在 `submitPlayerAction` 里记，不在服务层。
    const worn = await submitPlayerAction(
      handle.db,
      slug,
      "无名者",
      { kind: "wear", slots: { armor: "发黄的裹尸布", weapon: "撬弯的棺钉" } },
      // 批量换装不跑计划，只跑外观增量：两份都给它，省得再建一个空实现。
      { service: appearance, inferenceService: appearance },
    );
    // 一次提交就是一份计划：批量换装单独成批，不挤进 `actions`。
    expect(worn.plan?.actions).toEqual([]);
    // 差异按槽位表顺序展开：武器换上、饰品清空（护甲没变，不进差异）。
    expect(worn.plan?.wear).toEqual([
      { kind: "equip", itemName: "撬弯的棺钉", slot: "weapon" },
      { kind: "unequip", slot: "accessory" },
    ]);
    // 只有一个动作额度也放得下：它不占 `MAX_ACTIONS_PER_TURN`。
    expect(appearance.calls).toBe(1);

    const state = await stateOf(slug);
    const nameless = await actorNamed(slug, "无名者");
    expect(nameless?.equipment.weapon).toBe("撬弯的棺钉");
    // 没给的槽表示空着：饰品被卸下，护甲按提交的布局留着。
    expect(nameless?.equipment.accessory).toBeUndefined();
    expect(nameless?.equipment.armor).toBe("发黄的裹尸布");
    // 道具不出背包：卸下的断链仍在身上（只是不再计入穿戴）。
    expect(nameless?.items.map((item) => item.name)).toContain("颈上的断链");
    // 逐件落公共事件（世界事实），外观重算只写一次；顺序按槽位表，不按提交顺序。
    expect(state.messages.map((message) => message.kind)).toEqual([
      "equip",
      "unequip",
      "appearance",
    ]);
    expect(state.messages[0]?.content).toBe("无名者穿上了撬弯的棺钉（武器）。");
    expect(state.messages[1]?.content).toBe("无名者卸下了颈上的断链（饰品）。");
    // 自己的记忆一条：一次提交一条行动结果。
    const own =
      (await getGameMemories(handle.db, state.game.id))
        .find((memory) => memory.name === "无名者")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(own).toContain("你整理了装备：穿上了撬弯的棺钉（武器）、卸下了颈上的断链（饰品）。");
    expect(own.match(/# 行动结果/g)).toHaveLength(1);

    // 一个回合：顺位计数 +1。
    const after = (await readActionOrderOp(handle.db, slug, order.id)).order;
    const namelessEntry = after?.entries.find((entry) => entry.actorName === "无名者");
    expect(namelessEntry?.turnsTaken).toBe(1);
  });

  it("空差异与脏布局都整批拒绝，不烧回合", async () => {
    const slug = await newGame("批量换装拒绝测试局");
    await takeActorControl(handle.db, slug, "无名者");
    const { order } = await createActionOrderOp(handle.db, slug);
    const appearance = new CountingAppearanceService("不该被调用");
    // 没轮到时先挡在门外：这批换装根本不收，也不留痕。
    await expect(
      submitPlayerAction(
        handle.db,
        slug,
        "无名者",
        { kind: "wear", slots: { armor: "发黄的裹尸布" } },
        { service: appearance, inferenceService: appearance },
      ),
    ).rejects.toThrow("还没轮到自己：换装只在它的回合里做");
    expect(appearance.calls).toBe(0);

    await advanceTo(slug, "无名者");

    // 目标布局与当前穿戴一致：拒绝，不推进。
    await expect(
      submitPlayerAction(
        handle.db,
        slug,
        "无名者",
        { kind: "wear", slots: { armor: "发黄的裹尸布", accessory: "颈上的断链" } },
        { service: appearance, inferenceService: appearance },
      ),
    ).rejects.toThrow("没有需要提交的换装");
    const untouched = (await readActionOrderOp(handle.db, slug, order.id)).order;
    expect(untouched?.entries.find((entry) => entry.actorName === "无名者")?.turnsTaken).toBe(0);

    // 整批校验：一件不在身上，其余也不落账。
    await expect(
      playerWear(handle.db, slug, "无名者", {
        slots: { armor: "发黄的裹尸布", weapon: "掘墓人的铁锹" },
      }),
    ).rejects.toThrow("没有这件道具");
    const nameless = await actorNamed(slug, "无名者");
    expect(nameless?.equipment.weapon).toBeUndefined();
    expect(appearance.calls).toBe(0);
  });

  it("批量换装也只对玩家角色开放，且仍要内容声明 equip / unequip", async () => {
    const slug = await newGame("批量换装权限测试局");
    await takeActorControl(handle.db, slug, "奥德里克");
    await expect(
      playerWear(handle.db, slug, "奥德里克", { slots: { weapon: "掘墓人的铁锹" } }),
    ).rejects.toThrow("批量换装只对默认玩家开放");

    // 主角没有声明穿脱能力时，批量路径与单件路径一样被拒（能力由内容声明）。
    const noWear = {
      ...BELL_MONASTERY_WORLD,
      actors: BELL_MONASTERY_WORLD.actors.map((actor) =>
        actor.name === "无名者"
          ? {
              ...actor,
              actions: actor.actions.filter((kind) => kind !== "equip" && kind !== "unequip"),
            }
          : actor,
      ),
    };
    const bare = await newGame("批量换装无能力测试局", noWear);
    await takeActorControl(handle.db, bare, "无名者");
    await expect(
      playerWear(handle.db, bare, "无名者", { slots: { weapon: "撬弯的棺钉" } }),
    ).rejects.toThrow("不会装备：equip 是固有动作");
  });
});

/** 数一次外观推理：批量换装只该触发一次。 */
class CountingAppearanceService implements ChatCompletionService {
  calls = 0;

  constructor(private readonly appearance: string) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const toolCalls = [
      {
        id: randomUUID(),
        type: "function" as const,
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: this.appearance }),
        },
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

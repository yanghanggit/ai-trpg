import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actors } from "../src/db/schema";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { declareDeaths } from "../src/game-ops/death-declare";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { actorItemSeq, dropBagItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function call(name: string, args: Record<string, unknown> = {}): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

class ScriptedService implements ChatCompletionService {
  private pending: ToolCall[];

  constructor(toolCalls: ToolCall[]) {
    this.pending = [...toolCalls];
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const toolCalls = this.pending.splice(0, 1);
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("bell monastery crypt ending", () => {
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

  it("puts the rat king's clapper back on the altar, opens the crypt, and lets the crypt end the game", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "钟窖收束测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "无名者");
    await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "墓园" });
    await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "地窖" });

    // 钟舌是鼠王随身收着的 special，不是身体材料：死亡宣布时转入尸体掉落背包。
    // 注意：偷窃不再比敏捷，「活着的钟舌偷不到」不再是引擎拦下来的——这条主线
    // 现在靠内容（鼠王打不动、钟舌是它随身的唯一目标）而不是判定来维持。
    // 鼠王打不动（block 100）：这里直接写库把 hp 归零跳过战斗，钟舌留在它的背包里。
    // 与 `actor-status.test.ts` 里造尸体的做法一致；存取边界只约束 src/game。
    const corpse = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "鼠王");
    if (!corpse) {
      throw new Error("缺少鼠王");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, corpse.id));
    await declareDeaths(handle.db, slug, { openTasks: false });
    const looted = await playerTurn(handle.db, slug, "无名者", {
      kind: "loot",
      target: "鼠王",
      items: [await dropBagItemSeq(handle.db, slug, "鼠王", "旧钟的钟舌")],
    });
    expect(looted.ok).toBe(true);

    // 把钟舌对上祭坛布景：这一步只写舞台事件，开门的决定留给地窖的 stage 回合。
    const altarScenerySeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "altar")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (altarScenerySeq === undefined) {
      throw new Error("缺少祭坛布景");
    }
    const used = await playerTurn(handle.db, slug, "无名者", {
      kind: "fit",
      item: await actorItemSeq(handle.db, slug, "无名者", "旧钟的钟舌"),
      targetItem: altarScenerySeq,
    });
    expect(used.ok).toBe(true);
    const afterUse = await getGameState(handle.db, slug);
    expect(afterUse.messages.some((message) => message.content.includes("祭坛"))).toBe(true);
    const memoriesAfterUse = await getGameMemories(handle.db, created.game.id);
    const cellarMemory = memoriesAfterUse.find((memory) => memory.name === "地窖");
    expect(cellarMemory?.messages.some((message) => message.content.includes("祭坛"))).toBe(true);

    // 地窖这座舞台看到钟舌归位，才把后墙的通道打开。
    const cryptSeq = afterUse.world.stages.find((stage) => stage.name === "钟窖")?.seq;
    if (cryptSeq === undefined) {
      throw new Error("缺少舞台: 钟窖");
    }
    const opened = await runStageTurn(
      handle.db,
      slug,
      "地窖",
      new ScriptedService([
        call("open_passage", { targetStageSeq: cryptSeq }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(opened.ok).toBe(true);
    expect(opened.plan?.actions).toEqual([{ kind: "open_passage", targetStageSeq: cryptSeq }]);

    const afterOpen = await getGameState(handle.db, slug);
    const cellar = afterOpen.world.stages.find((stage) => stage.name === "地窖");
    const crypt = afterOpen.world.stages.find((stage) => stage.name === "钟窖");
    expect(
      afterOpen.world.connections.find(
        (connection) => connection.fromStageId === cellar?.id && connection.toStageId === crypt?.id,
      )?.passage,
    ).toBe("open");

    const moved = await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "钟窖" });
    expect(moved.ok).toBe(true);

    // 收束报告由钟窖自己发出：源头压在它这里，别处报不了。
    const notification =
      "钟舌归位后地窖后墙裂开，钟窖露了出来；钟腹底下压着最早病死的人，黑疖病的源头就在这里。";
    const reported = await runStageTurn(
      handle.db,
      slug,
      "钟窖",
      new ScriptedService([
        call("notify_world", { content: notification }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(reported.ok).toBe(true);
    expect(reported.plan?.actions).toEqual([{ kind: "notify_world", notification }]);

    const memoriesAfterReport = await getGameMemories(handle.db, created.game.id);
    const worldMemory = memoriesAfterReport.find((memory) => memory.ownerType === "world");
    expect(worldMemory?.messages.some((message) => message.content.includes(notification))).toBe(
      true,
    );

    // 游戏编排里的 world 是占位回合，不裁决报告；报告留在 world memory，游戏保持 active。
    const state = await getGameState(handle.db, slug);
    expect(state.game.status).toBe("active");
    const king = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "鼠王");
    expect(king?.hp).toBe(0);
  });

  it("lets only a character with the craft work a scenery, and only with an item that fits", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "对上授权测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const slug = created.game.slug;

    const lockScenerySeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "lock")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (lockScenerySeq === undefined) {
      throw new Error("缺少锁孔布景");
    }
    // 奥德里克带着闸门钥匙，却没有这门手艺：钥匙在他手上只是一块铁。
    await takeActorControl(handle.db, slug, "奥德里克");
    await expect(
      playerTurn(handle.db, slug, "奥德里克", {
        kind: "fit",
        item: await actorItemSeq(handle.db, slug, "奥德里克", "闸门钥匙"),
        targetItem: lockScenerySeq,
      }),
    ).rejects.toThrow("不能使用动作: fit");

    // 布景必须真的在本舞台：对上不接受凭空点另一个舞台的布景。
    await takeActorControl(handle.db, slug, "无名者");
    await expect(
      playerTurn(handle.db, slug, "无名者", {
        kind: "fit",
        item: await actorItemSeq(handle.db, slug, "无名者", "撬弯的棺钉"),
        targetItem: lockScenerySeq,
      }),
    ).rejects.toThrow("当前舞台没有这件布景道具");
    // 锁孔布景在铁闸门：先走到那里，再验会手艺的人拿错了东西也不行。
    const moved = await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "墓园" });
    expect(moved.ok).toBe(true);
    const movedToGate = await playerTurn(handle.db, slug, "无名者", { kind: "move", to: "铁闸门" });
    expect(movedToGate.ok).toBe(true);
    await expect(
      playerTurn(handle.db, slug, "无名者", {
        kind: "fit",
        item: await actorItemSeq(handle.db, slug, "无名者", "撬弯的棺钉"),
        targetItem: lockScenerySeq,
      }),
    ).rejects.toThrow("没有可以拿去对上的词缀");
  });
});

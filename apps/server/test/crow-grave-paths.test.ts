import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CROW_GRAVE_WORLD } from "../seeds/dark-fantasy";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { actorItemSeq, zoneItemSeq } from "./item-seq";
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

async function createCrowGraveGame(handle: DatabaseHandle, name: string) {
  const created = await createGame(handle.db, {
    username: DEVELOPER_USER.username,
    name,
    world: CROW_GRAVE_WORLD,
  });
  await takeActorControl(handle.db, created.game.slug, "拾骨人伊莱");
  return created;
}

/**
 * 鸦葬岗的 e2e：两条路线都从真实建局、真实玩家动作、真实 stage/world 回合走完。
 *
 * 推理端用 ScriptedService 固定成“舞台已经看懂事件”的那一步；
 * 这里验证的是内容链路与引擎接线，不是 LLM 的临场判断。
 */
describe.skipIf(!testDatabaseUrl)("crow grave e2e", () => {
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

  it("picks up the cellar pin, opens the sealed cellar, enters it, and lets the cellar end the game", async () => {
    const created = await createCrowGraveGame(handle, "鸦葬岗封尸窖 e2e");
    const slug = created.game.slug;

    // 窖钉卡在中庭的尸车里；拾取是普通的区域拾取。
    const picked = await playerTurn(handle.db, slug, "拾骨人伊莱", {
      kind: "pickup",
      zone: "尸车",
      item: await zoneItemSeq(handle.db, slug, "鸦葬岗", "尸车", "窖钉"),
    });
    expect(picked.ok).toBe(true);

    // 把窖钉对上锁石布景：这一步只写舞台事件，开门留给鸦葬岗的 stage 回合。
    const lockStoneSeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "lock-stone")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (lockStoneSeq === undefined) {
      throw new Error("缺少锁石布景");
    }
    const used = await playerTurn(handle.db, slug, "拾骨人伊莱", {
      kind: "fit",
      item: await actorItemSeq(handle.db, slug, "拾骨人伊莱", "窖钉"),
      targetItem: lockStoneSeq,
    });
    expect(used.ok).toBe(true);
    const afterUse = await getGameState(handle.db, slug);
    expect(afterUse.messages.some((message) => message.content.includes("锁石"))).toBe(true);
    const memoriesAfterUse = await getGameMemories(handle.db, created.game.id);
    const graveyardMemory = memoriesAfterUse.find((memory) => memory.name === "鸦葬岗");
    expect(graveyardMemory?.messages.some((message) => message.content.includes("锁石"))).toBe(
      true,
    );

    // 鸦葬岗这座舞台看到窖钉归位，才把石壁后的通道打开。
    const cellarSeq = afterUse.world.stages.find((stage) => stage.name === "封尸窖")?.seq;
    if (cellarSeq === undefined) {
      throw new Error("缺少舞台: 封尸窖");
    }
    const opened = await runStageTurn(
      handle.db,
      slug,
      "鸦葬岗",
      new ScriptedService([
        call("open_passage", { targetStageSeq: cellarSeq }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(opened.ok).toBe(true);
    expect(opened.plan?.actions).toEqual([{ kind: "open_passage", targetStageSeq: cellarSeq }]);

    const afterOpen = await getGameState(handle.db, slug);
    const graveyard = afterOpen.world.stages.find((stage) => stage.name === "鸦葬岗");
    const cellar = afterOpen.world.stages.find((stage) => stage.name === "封尸窖");
    expect(
      afterOpen.world.connections.find(
        (connection) =>
          connection.fromStageId === graveyard?.id && connection.toStageId === cellar?.id,
      )?.passage,
    ).toBe("open");

    const moved = await playerTurn(handle.db, slug, "拾骨人伊莱", { kind: "move", to: "封尸窖" });
    expect(moved.ok).toBe(true);

    // 收束报告由封尸窖自己发出：窖底的东西只在这里见光。
    const notification =
      "锁石后的石壁裂开，封尸窖见了光；窖底的骨渣、烂裹尸布和一口没有钉死的小棺露了出来。";
    const reported = await runStageTurn(
      handle.db,
      slug,
      "封尸窖",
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
  });

  it("steals the tower key from the mad corpse-collector, unlocks the tower, and lets the tower report to the world", async () => {
    const created = await createCrowGraveGame(handle, "鸦葬岗守夜塔 e2e");
    const slug = created.game.slug;

    // 钥匙在卡尔背包里、不在穿戴槽；活着也能偷。
    const stolen = await playerTurn(handle.db, slug, "拾骨人伊莱", {
      kind: "steal",
      target: "收尸人卡尔",
      item: await actorItemSeq(handle.db, slug, "收尸人卡尔", "塔门钥匙"),
    });
    expect(stolen.ok).toBe(true);

    const towerDoorSeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "tower-door")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (towerDoorSeq === undefined) {
      throw new Error("缺少塔门布景");
    }
    const used = await playerTurn(handle.db, slug, "拾骨人伊莱", {
      kind: "fit",
      item: await actorItemSeq(handle.db, slug, "拾骨人伊莱", "塔门钥匙"),
      targetItem: towerDoorSeq,
    });
    expect(used.ok).toBe(true);

    const beforeOpen = await getGameState(handle.db, slug);
    const towerSeq = beforeOpen.world.stages.find((stage) => stage.name === "守夜塔")?.seq;
    if (towerSeq === undefined) {
      throw new Error("缺少舞台: 守夜塔");
    }
    const opened = await runStageTurn(
      handle.db,
      slug,
      "鸦葬岗",
      new ScriptedService([
        call("open_passage", { targetStageSeq: towerSeq }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(opened.ok).toBe(true);
    expect(opened.plan?.actions).toEqual([{ kind: "open_passage", targetStageSeq: towerSeq }]);

    const afterOpen = await getGameState(handle.db, slug);
    const graveyard = afterOpen.world.stages.find((stage) => stage.name === "鸦葬岗");
    const tower = afterOpen.world.stages.find((stage) => stage.name === "守夜塔");
    expect(
      afterOpen.world.connections.find(
        (connection) =>
          connection.fromStageId === graveyard?.id && connection.toStageId === tower?.id,
      )?.passage,
    ).toBe("open");

    const moved = await playerTurn(handle.db, slug, "拾骨人伊莱", { kind: "move", to: "守夜塔" });
    expect(moved.ok).toBe(true);

    const notification = "塔门上的锁开了，有人走上了守夜塔；塔顶的火盆边堆着干芦苇。";
    const reported = await runStageTurn(
      handle.db,
      slug,
      "守夜塔",
      new ScriptedService([
        call("notify_world", { content: notification }),
        call("finish_stage_turn", {}),
      ]),
    );
    expect(reported.ok).toBe(true);
    expect(reported.plan?.actions).toEqual([{ kind: "notify_world", notification }]);

    const state = await getGameState(handle.db, slug);
    expect(state.game.status).toBe("active");
  });
});

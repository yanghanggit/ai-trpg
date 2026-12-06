import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import { recordWorldTurn } from "../../action-order";
import { GameError } from "../../errors";
import { MAX_WORLD_NOTIFICATIONS_PER_TURN } from "../../kernel/limits";
import type { WorldPlan } from "../../kernel/types";
import { appendMemoryMessages, loadAgentMemory } from "../../memory";
import { MEMORY_KINDS } from "../../memory/kinds";
import { appendStageDirective } from "../../memory/world-channel";
import { advanceGameClock, bumpGameVersion, lockGameRow } from "../../persistence/games";
import { listStagesOfWorld } from "../../persistence/stages";
import { loadWorldByGame } from "../../persistence/worlds";
import { WORLD_TOOL_NAMES } from "./tool-names";

/**
 * 把 world 的通知应用到数据库；业务校验失败时写 world memory 并返回 false。
 *
 * world 不结束游戏：这里只写 stage memory 与版本，不碰 games.status。
 * 真实世界仲裁只在开发期单独运行；游戏编排只以空计划调用它收轮。
 */
export async function applyWorldPlan(
  db: Database,
  gameId: string,
  plan: WorldPlan | null,
  loopSuccess: boolean,
  trace?: TraceContext,
): Promise<boolean> {
  await traceEvent(trace, { event: "plan", actions: plan?.actions ?? [] });
  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能继续行动: ${game.status}`);
    }
    const world = await loadWorldByGame(tx, gameId);
    if (!world) {
      throw new GameError("invalid_state", `游戏缺少 world: ${gameId}`);
    }
    const memory = await loadAgentMemory(tx, gameId, "world", world.id);
    if (!memory) {
      throw new GameError("invalid_state", `world 缺少 memory: ${world.id}`);
    }
    const actions = plan?.actions ?? [];
    const worldActions = world.actions;

    const reject = async (content: string): Promise<false> => {
      await appendMemoryMessages(tx, memory.row.id, [
        {
          type: "human",
          content: `# 世界裁决\n${content}`,
          metadata: { kind: MEMORY_KINDS.actionRejected, loopSuccess },
        },
      ]);
      await traceEvent(trace, {
        event: "rejected",
        code: MEMORY_KINDS.actionRejected,
        reason: content,
      });
      return false;
    };

    // 没提交计划 = 回合没走完（失败或漏调终止工具），仍算拒绝；
    // 显式提交空计划 = 本轮没有世界级变更，是合法的 no-op，不写记忆也不改版本。
    if (plan === null) {
      return reject("本轮没有产生有效世界计划，状态未改变。");
    }
    if (actions.length === 0) {
      // 显式空计划也是世界的一次回合：时间照走，只是没有世界级变更要写。
      await advanceGameClock(tx, gameId);
      await recordWorldTurn(tx, gameId, world.name);
      return true;
    }
    if (actions.length > MAX_WORLD_NOTIFICATIONS_PER_TURN) {
      return reject(`本轮最多 ${MAX_WORLD_NOTIFICATIONS_PER_TURN} 条世界通知。`);
    }
    if (!worldActions.includes("notify_stage")) {
      return reject(`world 没有 ${WORLD_TOOL_NAMES.notifyStage} 能力。`);
    }

    const stageRows = await listStagesOfWorld(tx, world.id);
    const stageByName = new Map(stageRows.map((stage) => [stage.name, stage]));
    for (const action of actions) {
      if (!stageByName.has(action.stageName)) {
        return reject(`world 找不到目标舞台: ${action.stageName}`);
      }
    }

    // 校验全部通过 = 这一回合真的会落账：此后写的记忆落在新的一刻。
    await advanceGameClock(tx, gameId);
    await recordWorldTurn(tx, gameId, world.name);
    const now = new Date();
    for (const action of actions) {
      const stage = stageByName.get(action.stageName);
      if (!stage) {
        throw new GameError("invalid_state", `world 找不到目标舞台: ${action.stageName}`);
      }
      await appendStageDirective(tx, gameId, stage.id, world.id, action.content, trace);
      await traceEvent(trace, {
        event: "applied",
        actionKind: action.kind,
        detail: { stageName: action.stageName },
      });
    }

    await bumpGameVersion(tx, gameId, now);
    return true;
  });
}

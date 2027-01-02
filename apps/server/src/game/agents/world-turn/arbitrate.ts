import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { actionsInPhase } from "../../actions/catalog";
import { GameError } from "../../errors";
import type { WorldPlan } from "../../kernel/plan/world";
import { MEMORY_KINDS } from "../../memory/kinds";
import { appendMemoryMessages, loadAgentMemory } from "../../memory/store";
import { appendStageDirective } from "../../memory/world-channel";
import { advanceTurnClock, bumpGameVersion, lockGameRow } from "../../persistence/games";
import { consumeTurnPlanInTx } from "../../persistence/plans";
import { listStagesOfWorld } from "../../persistence/stages";
import { loadWorldByGame } from "../../persistence/worlds";
import { recordWorldTurn } from "../../round/turns";
import { WORLD_TOOL_NAMES } from "./tool-names";

type WorldApplyOutcome = { ok: boolean; rejection?: string };

async function runWorldPlanTransaction(
  db: Database,
  gameId: string,
  plan: WorldPlan | null,
  loopSuccess: boolean,
  trace: TraceContext | undefined,
  options: { consumePlanId?: string },
  apply: boolean,
): Promise<WorldApplyOutcome> {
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
    if (options.consumePlanId !== undefined) {
      await consumeTurnPlanInTx(tx, {
        gameId,
        planId: options.consumePlanId,
        kind: "world",
        subjectId: world.id,
      });
    }
    const memory = await loadAgentMemory(tx, gameId, "world", world.id);
    if (!memory) {
      throw new GameError("invalid_state", `world 缺少 memory: ${world.id}`);
    }
    const actions = plan?.actions ?? [];
    const worldActions = actionsInPhase(world.actions, "world-turn");

    const reject = async (content: string, kind: string): Promise<WorldApplyOutcome> => {
      await appendMemoryMessages(tx, memory.row.id, [
        {
          type: "human",
          content: `# 世界裁决\n${content}`,
          metadata: { kind, loopSuccess },
        },
      ]);
      await traceEvent(trace, {
        event: "rejected",
        code: kind,
        reason: content,
      });
      return { ok: false, rejection: content };
    };

    // 没提交计划 = 回合没走完（失败或漏调终止工具），仍算拒绝；
    // 显式提交空计划 = 本回合没有世界级变更，是合法的 no-op，不写记忆也不改版本。
    if (plan === null) {
      return reject("本回合没有产生有效世界计划，状态未改变。", MEMORY_KINDS.planFailed);
    }
    if (actions.length === 0) {
      if (!apply) {
        return { ok: true };
      }
      // 显式空计划也是世界的一次回合：时间照走，只是没有世界级变更要写。
      await advanceTurnClock(tx, gameId);
      await recordWorldTurn(tx, gameId, world.name);
      return { ok: true };
    }
    if (!worldActions.includes("notify_stage")) {
      return reject(
        `world 没有 ${WORLD_TOOL_NAMES.notifyStage} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }

    const stageRows = await listStagesOfWorld(tx, world.id);
    const stageBySeq = new Map(stageRows.map((stage) => [stage.seq, stage]));
    for (const action of actions) {
      if (!stageBySeq.has(action.stageSeq)) {
        return reject(
          `world 找不到目标舞台（舞台序号 ${action.stageSeq}）。`,
          MEMORY_KINDS.actionRejected,
        );
      }
    }

    if (!apply) {
      return { ok: true };
    }

    // 校验全部通过 = 这一回合真的会落账：此后写的记忆落在新的一刻。
    await advanceTurnClock(tx, gameId);
    await recordWorldTurn(tx, gameId, world.name);
    const now = new Date();
    for (const action of actions) {
      const stage = stageBySeq.get(action.stageSeq);
      if (!stage) {
        throw new GameError("invalid_state", `world 找不到目标舞台（舞台序号 ${action.stageSeq}）`);
      }
      await appendStageDirective(tx, gameId, stage.id, world.id, action.content, trace);
      await traceEvent(trace, {
        event: "applied",
        actionKind: action.kind,
        detail: { stageName: stage.name },
      });
    }

    await bumpGameVersion(tx, gameId, now);
    return { ok: true };
  });
}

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
  options: { consumePlanId?: string; tracePlan?: boolean } = {},
): Promise<boolean> {
  if (options.tracePlan !== false) {
    await traceEvent(trace, { event: "plan", actions: plan?.actions ?? [] });
  }
  const outcome = await runWorldPlanTransaction(
    db,
    gameId,
    plan,
    loopSuccess,
    trace,
    options.consumePlanId === undefined ? {} : { consumePlanId: options.consumePlanId },
    true,
  );
  return outcome.ok;
}

/** 建 plan 时的当期校验：写拒绝记忆但不落账、不推进回合时刻。 */
export async function validateWorldPlan(
  db: Database,
  gameId: string,
  plan: WorldPlan | null,
  loopSuccess: boolean,
  trace?: TraceContext,
): Promise<{ ok: boolean; rejection?: string }> {
  const outcome = await runWorldPlanTransaction(db, gameId, plan, loopSuccess, trace, {}, false);
  return {
    ok: outcome.ok,
    ...(outcome.rejection === undefined ? {} : { rejection: outcome.rejection }),
  };
}

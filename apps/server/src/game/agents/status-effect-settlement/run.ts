import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { describeError, GameError } from "../../../game/errors";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { getGameStateSlice } from "../../game-state";
import { statusEffectParticipatesInAppearance } from "../../kernel/status-effects";
import { loadActorForUpdate, setActorStatusEffects } from "../../persistence/actors";
import { bumpGameVersion } from "../../persistence/games";
import { recordStatusEffectRemoval } from "../../status-effects/removal";
import type { StatusEffectTickResult } from "../../status-effects/tick";
import { combatReadoutOf } from "../../values/readout";
import { DEFAULT_STATUS_EFFECT_SETTLEMENT_MAX_ITERATIONS } from "../loop-defaults";
import { runTurnLoop } from "../turn-loop/turn";
import {
  buildStatusEffectSettlementPrompt,
  buildStatusEffectSettlementSystemPrompt,
} from "./prompt";
import { STATUS_EFFECT_SETTLEMENT_TOOL_NAMES } from "./tool-names";
import { buildFinishStatusSettlementTool, buildRemoveStatusEffectTool } from "./tools";

export type StatusEffectSettlementOutcome = {
  actorName: string;
  evaluation: "applied" | "noop" | "failed";
  /** 失败原因；`applied` / `noop` 时为引擎给的短说明。 */
  reason?: string;
  removed: { key: string; name: string }[];
  /** 移掉的里面有看得见的：外观欠一次重算。 */
  appearanceChanged: boolean;
};

export type StatusEffectSettlementPhaseResult =
  | { ok: true; outcome: StatusEffectSettlementOutcome | undefined }
  | { ok: false; reason: string };

/**
 * 结算端的容错入口：时长与数值已经提交，补充后果失败只记轨迹与告警，
 * 不能把已经落账的回合反过来判成失败；原因交回调用方进结果面的缺口。
 */
export async function runStatusEffectSettlement(
  db: Database,
  gameId: string,
  actorId: string,
  tick: StatusEffectTickResult,
  options: StatusEffectSettlementOptions = {},
): Promise<StatusEffectSettlementPhaseResult> {
  try {
    return {
      ok: true,
      outcome: await settleAgentStatusEffects(db, gameId, actorId, tick, options),
    };
  } catch (error) {
    const reason = describeError(error);
    await traceEvent(options.trace, {
      event: "phase",
      name: "status-effect-settlement",
      status: "failed",
      detail: { reason },
    });
    options.logger?.warn("状态效果补充结算失败", error);
    return { ok: false, reason };
  }
}

export type StatusEffectSettlementOptions = {
  service?: ChatCompletionService;
  trace?: TraceContext;
  logger?: Logger;
};

/**
 * 先算完，再补：进来的是这一回合的计算结果（含本回合到期的条目，到期那回合仍执行一次）。
 * 这里只补推理那一段——移除当事人身上的效果，不改时长、不写数值；没有推理条目时一步都不跑。
 */
export async function settleAgentStatusEffects(
  db: Database,
  gameId: string,
  actorId: string,
  tick: StatusEffectTickResult,
  options: StatusEffectSettlementOptions = {},
): Promise<StatusEffectSettlementOutcome | undefined> {
  const agentTicks = tick.ticks.filter((entry) => entry.mode === "agent");
  if (agentTicks.length === 0 || !tick.alive) {
    return undefined;
  }
  const { actor, stage, world, rules } = await locate(db, gameId, actorId);
  const fail = (reason: string): StatusEffectSettlementOutcome => ({
    actorName: actor.name,
    evaluation: "failed",
    reason,
    removed: [],
    appearanceChanged: false,
  });
  if (!options.service) {
    await traceEvent(options.trace, {
      event: "phase",
      name: "status-effect-settlement",
      status: "skipped",
      actorName: actor.name,
      detail: { reason: "未配置 LLM service" },
    });
    return fail("未配置 LLM service");
  }

  const readout = combatReadoutOf(actor, rules);
  const statusEffectKeys = actor.statusEffects.map((statusEffect) => statusEffect.key);
  const removeStatusEffectTool = buildRemoveStatusEffectTool(statusEffectKeys);
  const finishStatusSettlementTool = buildFinishStatusSettlementTool();
  const removals: string[] = [];
  let submitted = false;

  const loop = await runTurnLoop(
    {
      site: "status-effect-settlement",
      name: `${actor.name}状态效果`,
      inputMessage: buildStatusEffectSettlementPrompt({
        actorName: actor.name,
        stageName: stage.name,
        ticks: agentTicks,
        statusEffects: actor.statusEffects,
        host: {
          hp: actor.hp,
          maxHp: readout.stats.maxHp,
          strengths: readout.sources,
          finals: { damage: readout.stats.damage, block: readout.stats.block },
        },
        terminalToolName: finishStatusSettlementTool.function.name,
      }),
      messages: [{ type: "system", content: buildStatusEffectSettlementSystemPrompt(world) }],
      tools: [removeStatusEffectTool, finishStatusSettlementTool],
      handlers: {
        [removeStatusEffectTool.function.name]: (args) => {
          if (submitted) {
            throw new GameError("invalid_action", "计划已提交");
          }
          const key = typeof args.statusEffectKey === "string" ? args.statusEffectKey.trim() : "";
          if (!statusEffectKeys.includes(key)) {
            throw new GameError(
              "invalid_action",
              `${STATUS_EFFECT_SETTLEMENT_TOOL_NAMES.remove} 的 key 不在当事人身上`,
            );
          }
          if (!removals.includes(key)) {
            removals.push(key);
          }
          return `已记录移除 ${key}`;
        },
        [finishStatusSettlementTool.function.name]: () => {
          submitted = true;
          return "结算已提交";
        },
      },
      service: options.service,
    },
    [finishStatusSettlementTool],
    {
      maxIterations: DEFAULT_STATUS_EFFECT_SETTLEMENT_MAX_ITERATIONS,
      // 结算的补充后果：失败只等于这一回合没有移除，不重试、不回滚已算完的部分。
      errorRetries: 0,
      loopId: randomUUID(),
      ...(options.trace ? { trace: options.trace } : {}),
    },
  );

  if (!loop.success) {
    const failure = loop.iterations
      .flatMap((iteration) => (iteration.completion.error ? [iteration.completion.error] : []))
      .at(-1);
    return fail(failure?.message ?? "结算未完成");
  }
  if (removals.length === 0) {
    return {
      actorName: actor.name,
      evaluation: "noop",
      reason: "判定为不移除",
      removed: [],
      appearanceChanged: false,
    };
  }

  const outcome = await writeRemovals(db, gameId, actorId, stage.id, removals, options);
  await traceEvent(options.trace, {
    event: "phase",
    name: "status-effect-settlement",
    status: "ok",
    actorName: actor.name,
    detail: { removed: outcome.removed.map((item) => item.key) },
  });
  return { actorName: actor.name, evaluation: "applied", ...outcome };
}

async function locate(db: Database, gameId: string, actorId: string) {
  const state = await getGameStateSlice(db, gameId);
  for (const stage of state.world.stages) {
    const actor = stage.actors.find((candidate) => candidate.id === actorId);
    if (actor) {
      return { actor, stage, world: state.world, rules: state.world.gameplayRules };
    }
  }
  throw new GameError("not_found", `actor 不存在: ${actorId}`);
}

/**
 * 读-改-写在一个事务里，键已经不在身上就跳过。
 * 只写当事人自述与公共事件：舞台看见的是外观变了，不是一条账。
 */
async function writeRemovals(
  db: Database,
  gameId: string,
  actorId: string,
  stageId: string,
  keys: readonly string[],
  options: StatusEffectSettlementOptions,
): Promise<{ removed: { key: string; name: string }[]; appearanceChanged: boolean }> {
  return db.transaction(async (tx) => {
    const actor = await loadActorForUpdate(tx, actorId);
    if (!actor) {
      throw new GameError("not_found", `actor 不存在: ${actorId}`);
    }
    const removed = actor.statusEffects.filter((statusEffect) => keys.includes(statusEffect.key));
    if (removed.length === 0) {
      return { removed: [], appearanceChanged: false };
    }
    const now = new Date();
    await setActorStatusEffects(
      tx,
      actorId,
      actor.statusEffects.filter((statusEffect) => !keys.includes(statusEffect.key)),
      now,
    );
    await bumpGameVersion(tx, gameId, now);
    for (const statusEffect of removed) {
      await recordStatusEffectRemoval(tx, {
        gameId,
        stageId,
        actor: { id: actorId, name: actor.name },
        statusEffect,
        ...(options.trace ? { trace: options.trace } : {}),
      });
    }
    return {
      removed: removed.map((statusEffect) => ({ key: statusEffect.key, name: statusEffect.name })),
      appearanceChanged: removed.some(statusEffectParticipatesInAppearance),
    };
  });
}

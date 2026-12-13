import type { Database } from "../../db/pool";
import { traceEvent } from "../../debug/trace";
import { runAffixPhase } from "../agents/affixes";
import { updateAppearance } from "../agents/appearance";
import { settleDeathsForAction } from "../agents/death";
import { describeError, GameError } from "../errors";
import type { DeathSettlement, DeathTaskState } from "../kernel/types";
import type { IncrementOptions, SettlePlanResult } from "./types";

/**
 * 结算的推理端：默认效果提交之后才跑，纯增量。
 *
 * 失败只等于「这次没有增量」——不回滚计算端结果，也不阻断后面其它阶段；不做跨回合补账，
 * 但失败要进过程轨迹。顺序固定：词缀 → 外观 → 死亡登记/宣布。
 */

export type IncrementResult = {
  /** 这次行动之后逐个收尾的死者；没有死者时是空数组。 */
  death: DeathSettlement[];
  /** 这次行动触发的死亡任务；job 模式由上层入队，inline 模式已跑完。 */
  deathTasks: DeathTaskState[];
  /** 取死者名单没能跑起来的原因；行动本身仍然成功。 */
  deathError?: string;
  /** 结算后的外观重算没做成的原因；落账已生效，缺的只是这一段增量。 */
  appearanceError?: string;
};

export async function runIncrementPhases(
  db: Database,
  gameId: string,
  actor: { id: string; name?: string },
  result: SettlePlanResult,
  options: IncrementOptions,
): Promise<IncrementResult> {
  if (result.affixRequests && result.affixRequests.length > 0) {
    // 每个道具各自结算：一个失败只丢自己的增量，不影响其余，也不影响已提交的默认效果。
    for (const request of result.affixRequests) {
      await runAffixPhase(db, gameId, request, options.service, options.trace, options.logger);
    }
  }

  // 改的是「别人看到的样子」：在事务外补一次外观推理。三种理由都算：这次动作换了装
  // （`affectsAppearance`）、玩家攒下的换装编辑还欠这一下（`appearanceStale`）、
  // 或者状态效果刚刚离开了可见集合。失败与死亡阶段一致，只记日志，不回滚已落账的状态。
  //
  // `actorAlive === false` 时跳过：状态效果可能在这个回合里把人打死，hp 已归零但尚未宣布，
  // 这具尸体由死亡管线按条件渲染，不能在这里套活人公式。
  let appearanceError: string | undefined;
  const appearanceAffected =
    (result.applied ?? []).some(({ affectsAppearance }) => affectsAppearance === true) ||
    result.appearanceStale === true ||
    options.effectsChangedAppearance === true;
  if (appearanceAffected && options.inferenceService && options.actorAlive !== false) {
    if (!actor.name) {
      throw new GameError("invalid_state", `actor 名称缺失: ${actor.id}`);
    }
    let failureReason: string | undefined;
    try {
      const appearance = await updateAppearance(db, gameId, actor.name, {
        service: options.inferenceService,
        ...(options.logger ? { logger: options.logger } : {}),
        ...(options.trace ? { trace: options.trace } : {}),
      });
      if (!appearance.ok) {
        failureReason = appearance.reason ?? "未生成外观";
      }
    } catch (error) {
      failureReason = describeError(error);
      options.logger?.warn("换装后外观重算失败", error);
    }
    await traceEvent(options.trace, {
      event: "phase",
      name: "appearance",
      status: failureReason ? "failed" : "ok",
      ...(failureReason ? { detail: { reason: failureReason } } : {}),
    });
    appearanceError = failureReason;
  }

  // 死亡在事务外登记与收尾：宣布要贴着这次行动，尸体推理则可以被调度到独立作业。
  // 一次行动可能打死多个目标，登记时带上触发动作的顺序；生成在 register 内逐人推进。
  const death = await settleDeathsForAction(db, gameId, {
    trigger: {
      actorId: actor.id,
      actorName: actor.name ?? actor.id,
      killed: result.killed ?? [],
    },
    dispatch: options.deathDispatch ?? "inline",
    ...(options.inferenceService ? { service: options.inferenceService } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.trace ? { trace: options.trace } : {}),
  });
  return {
    death: death.death,
    deathTasks: death.deathTasks,
    ...(death.deathError === undefined ? {} : { deathError: death.deathError }),
    ...(appearanceError === undefined ? {} : { appearanceError }),
  };
}

/**
 * 外观的编排：什么时候重算、走哪一条、失败记在哪。
 *
 * 渲染与落账在 `game/agents/appearance`；这里只决定要不要跑、选哪条变体。
 */

import type { Database } from "../db/pool";
import { createTurnTrace, type TraceContext, traceEvent } from "../debug/trace";
import {
  type AppearanceOutcome,
  findActorByName,
  getGameStateSlice,
  isAlive,
  rebuildAppearance,
  updateAppearance,
} from "../game";
import { renderCorpseAppearance } from "../game/agents/corpse";
import { describeError } from "../game/errors";
import type { StageTurnResult } from "../game/kernel/types";
import type { LlmServices } from "./services";

/**
 * 回合之后的外观：结算层只回意图，渲染与失败处理在这里。
 *
 * 死者跳过：hp 归零后由尸体管线按条件渲染，不套活人公式。
 */
export async function refreshTurnAppearance(
  db: Database,
  gameRef: string,
  actorName: string,
  input: { due: boolean; alive: boolean },
  services: LlmServices & { trace?: TraceContext },
): Promise<{ appearanceError?: string }> {
  if (!input.due || !input.alive) {
    return {};
  }
  let failure: string | undefined;
  try {
    const outcome = await updateAppearance(db, gameRef, actorName, {
      service: services.service,
      ...(services.logger === undefined ? {} : { logger: services.logger }),
      ...(services.trace === undefined ? {} : { trace: services.trace }),
    });
    if (!outcome.ok) {
      failure = outcome.reason ?? "未生成外观";
    }
  } catch (error) {
    failure = describeError(error);
    services.logger?.warn("回合后外观重算失败", error);
  }
  await traceEvent(services.trace, {
    event: "phase",
    name: "appearance",
    status: failure === undefined ? "ok" : "failed",
    ...(failure === undefined ? {} : { detail: { reason: failure } }),
  });
  return failure === undefined ? {} : { appearanceError: failure };
}

/** 到期效果离开可见集合之后：变了才重算，并广播。 */
export async function refreshAppearanceAfterEffects(
  db: Database,
  gameRef: string,
  actorName: string,
  changed: boolean,
  services: LlmServices & { trace?: TraceContext },
): Promise<AppearanceOutcome | null> {
  if (!changed) {
    return null;
  }
  return updateAppearance(db, gameRef, actorName, {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.trace === undefined ? {} : { trace: services.trace }),
  });
}

/**
 * 舞台施予可见效果之后补一次外观重算；失败只记日志与轨迹，不回滚已落账的效果。
 */
export async function refreshAppearanceForStageEffects(
  db: Database,
  result: StageTurnResult,
  services: LlmServices,
): Promise<void> {
  const targets = result.effects.filter((effect) => effect.appearanceChanged);
  if (targets.length === 0) {
    return;
  }
  const trace = createTurnTrace({ game: result.state.game, turnKind: "stage" });
  for (const target of targets) {
    try {
      await updateAppearance(db, result.state.game.slug, target.actorName, {
        service: services.service,
        ...(services.logger === undefined ? {} : { logger: services.logger }),
        ...(trace === undefined ? {} : { trace }),
      });
    } catch (error) {
      await traceEvent(trace, {
        event: "phase",
        name: "appearance",
        status: "failed",
        detail: { reason: describeError(error) },
      });
      services.logger?.warn("施予状态效果后外观重算失败", error);
    }
  }
}

/** 效果直接挂到身上之后：看得见的效果补一次重算与广播。 */
export async function refreshAppearanceForGrantedEffect(
  db: Database,
  gameRef: string,
  actorName: string,
  services: LlmServices,
): Promise<AppearanceOutcome> {
  return updateAppearance(db, gameRef, actorName, {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
  });
}

export type AppearanceInput = { actors: readonly string[] };

export type AppearanceResult = AppearanceOutcome & { actor: string };

/**
 * 按给定名单逐个重推外观：名字决定走哪条路径——活人重算，尸体刷新尸体外观。
 *
 * 两条路都不写外观变化事件：维护性重推不广播，见 `docs/appearance.md`。
 *
 * 名单由调用方给，引擎不代选，也没有隐式的「跳过尸体」：点名一具尸体就真的会重推它。
 * 这里也不顺手做收尾——hp 归零后的宣布与收尾属于 `deaths`，两个入口刻意分开，
 * 谁都不替对方多做一步。
 */
export async function advanceAppearance(
  db: Database,
  gameRef: string,
  input: AppearanceInput,
  services: LlmServices,
): Promise<{ results: AppearanceResult[] }> {
  // 一次快照判生死：外观任务不改 hp，名单里每一条看的是同一份状态。
  const state = await getGameStateSlice(db, gameRef);
  const options = { service: services.service };
  const results: AppearanceResult[] = [];
  for (const actorRef of new Set(input.actors)) {
    const target = findActorByName(state, actorRef).actor;
    const result = isAlive(target)
      ? await rebuildAppearance(db, gameRef, actorRef, options)
      : await renderCorpseAppearance(
          db,
          gameRef,
          actorRef,
          target.conditions?.text ?? null,
          options,
        );
    results.push({ actor: actorRef, ...result });
  }
  return { results };
}

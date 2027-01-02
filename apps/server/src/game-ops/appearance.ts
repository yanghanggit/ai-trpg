/**
 * 外观的编排：什么时候重算、走哪一条、失败记在哪。
 *
 * 渲染在 `game/agents/appearance`（只产出文本），落账、广播与兜底都在这里。
 */

import type { Database } from "../db/pool";
import { allActors, findActorByName } from "../game/actor-state/locate";
import { writeAppearanceSnapshot } from "../game/agents/appearance/record";
import { renderAppearance } from "../game/agents/appearance/run";
import { loadAppearanceSubject } from "../game/agents/appearance/subject";
import type {
  AppearanceCall,
  AppearanceOutcome,
  AppearanceParams,
} from "../game/agents/appearance/types";
import { describeError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import type { GameStateSlice, StageTurnResult } from "../game/kernel/game-state";
import { DEATH_SENTENCE } from "../game/kernel/observation-text/death";
import { isAlive } from "../game/lookup";
import { createTurnTrace, type TraceContext, traceEvent } from "../var-files/trace";
import type { LlmServices } from "./services";

/** 兜底外观不带渲染输入哈希：维护重推仍会重新渲染，不当命中复用。 */
const FALLBACK_KEY = "corpse-fallback";

/** 渲染并落账：广播由 `call.notify` 决定，key 与文本都没变时不写。 */
async function renderAndRecord(
  db: Database,
  gameRef: string,
  actorRef: string,
  call: AppearanceCall,
  params: AppearanceParams,
): Promise<AppearanceOutcome> {
  const rendered = await renderAppearance(db, gameRef, actorRef, call, params);
  if (!rendered.ok) {
    return {
      ok: false,
      appearance: null,
      reused: false,
      notified: false,
      ...(rendered.reason === undefined ? {} : { reason: rendered.reason }),
    };
  }
  const written = await writeAppearanceSnapshot(db, {
    subject: rendered.subject,
    key: rendered.key,
    rendererId: rendered.rendererId,
    text: rendered.text,
    notify: call.notify,
    reused: rendered.reused,
    ...(params.trace === undefined ? {} : { trace: params.trace }),
  });
  return {
    ok: true,
    appearance: written.text,
    reused: rendered.reused || !written.written,
    notified: written.notified,
  };
}

/** 按状态效果重算外观，并广播这次可见变化；输入没变就什么都不做。 */
export async function updateAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  params: AppearanceParams,
): Promise<AppearanceOutcome> {
  return renderAndRecord(
    db,
    gameRef,
    actorRef,
    { visibleState: { kind: "statusEffects" }, notify: true, label: "外观" },
    params,
  );
}

/** 维护性重推：同一条公式，不写变化事件。 */
export async function rebuildAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  params: AppearanceParams,
): Promise<AppearanceOutcome> {
  return renderAndRecord(
    db,
    gameRef,
    actorRef,
    { visibleState: { kind: "statusEffects" }, notify: false, label: "外观重推" },
    params,
  );
}

/**
 * 尸体外观：把情景条件交给渲染，不写变化事件。
 *
 * 条件缺失时用死亡陈述；渲染失败也把这段文字直接落成外观，原因照旧交回调用方。
 */
export async function refreshCorpseAppearance(
  db: Database,
  gameRef: string,
  actorRef: string,
  condition: string | null,
  params: AppearanceParams,
): Promise<AppearanceOutcome> {
  const visibleState = { kind: "given" as const, text: condition?.trim() || DEATH_SENTENCE };
  const outcome = await renderAndRecord(
    db,
    gameRef,
    actorRef,
    { visibleState, notify: false, label: "尸体外观" },
    params,
  );
  if (outcome.ok) {
    return outcome;
  }
  try {
    const subject = await loadAppearanceSubject(db, gameRef, actorRef, visibleState);
    await writeAppearanceSnapshot(db, {
      subject,
      key: FALLBACK_KEY,
      rendererId: "fallback",
      text: visibleState.text,
      notify: false,
      reused: false,
      ...(params.trace === undefined ? {} : { trace: params.trace }),
    });
  } catch (error) {
    params.logger?.warn(`尸体外观兜底写入失败: ${actorRef}`, error);
  }
  return outcome;
}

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
): Promise<{ appearanceError?: string; appearanceNotified?: boolean }> {
  if (!input.due || !input.alive) {
    return {};
  }
  let failure: string | undefined;
  let notified = false;
  try {
    const outcome = await updateAppearance(db, gameRef, actorName, {
      service: services.service,
      ...(services.logger === undefined ? {} : { logger: services.logger }),
      ...(services.trace === undefined ? {} : { trace: services.trace }),
    });
    if (!outcome.ok) {
      failure = outcome.reason ?? "未生成外观";
    } else {
      notified = outcome.notified;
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
  return {
    ...(failure === undefined ? {} : { appearanceError: failure }),
    ...(notified ? { appearanceNotified: true } : {}),
  };
}

/** 一次行动顺带改变其他角色穿戴引用之后：活人重算并广播，尸体按条件重算（不写变化事件）。 */
export async function refreshAppearanceForVictims(
  db: Database,
  gameRef: string,
  state: GameStateSlice,
  actorIds: readonly string[],
  services: LlmServices & { trace?: TraceContext },
): Promise<{ appearanceError?: string; appearanceNotified?: boolean }> {
  const params = {
    service: services.service,
    ...(services.logger === undefined ? {} : { logger: services.logger }),
    ...(services.trace === undefined ? {} : { trace: services.trace }),
  };
  const byId = new Map(allActors(state).map(({ actor }) => [actor.id, actor] as const));
  let failure: string | undefined;
  let notified = false;
  for (const actorId of new Set(actorIds)) {
    const actor = byId.get(actorId);
    if (actor === undefined) {
      continue;
    }
    try {
      const outcome = isAlive(actor)
        ? await updateAppearance(db, gameRef, actor.name, params)
        : await refreshCorpseAppearance(
            db,
            gameRef,
            actor.name,
            actor.conditions?.text ?? null,
            params,
          );
      if (outcome.ok) {
        notified ||= outcome.notified;
      } else {
        failure ??= outcome.reason ?? "未生成外观";
      }
    } catch (error) {
      failure ??= describeError(error);
      services.logger?.warn(`连带外观重算失败: ${actor.name}`, error);
    }
  }
  return {
    ...(failure === undefined ? {} : { appearanceError: failure }),
    ...(notified ? { appearanceNotified: true } : {}),
  };
}

/** 到期效果离开可见集合之后：变了才重算，并广播。 */
export async function refreshAppearanceAfterStatusEffects(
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
export async function refreshAppearanceForStageStatusEffects(
  db: Database,
  result: StageTurnResult,
  services: LlmServices,
): Promise<void> {
  const targets = result.statusEffects.filter((statusEffect) => statusEffect.appearanceChanged);
  if (targets.length === 0) {
    return;
  }
  const trace = createTurnTrace({
    game: result.state.game,
    user: result.state.game.ownerUsername,
    turnKind: "stage",
  });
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
export async function refreshAppearanceForGrantedStatusEffect(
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
  const params = { service: services.service };
  const results: AppearanceResult[] = [];
  for (const actorRef of new Set(input.actors)) {
    const target = findActorByName(state, actorRef).actor;
    const result = isAlive(target)
      ? await rebuildAppearance(db, gameRef, actorRef, params)
      : await refreshCorpseAppearance(
          db,
          gameRef,
          actorRef,
          target.conditions?.text ?? null,
          params,
        );
    results.push({ actor: actorRef, ...result });
  }
  return { results };
}

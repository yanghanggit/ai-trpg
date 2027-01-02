import type { Database } from "../../db/pool";
import type { Logger } from "../../logging";
import { type TraceContext, traceEvent } from "../../var-files/trace";
import { describeError, GameError } from "../errors";
import {
  PERMANENT_STATUS_EFFECT_DURATION,
  type StatusEffect,
  type StatusEffectMode,
  statusEffectDuration,
  statusEffectMode,
  statusEffectParticipatesInAppearance,
} from "../kernel/status-effects";
import { wearerView } from "../lookup";
import {
  damageActor,
  healActor,
  loadActorForUpdate,
  setActorStatusEffects,
} from "../persistence/actors";
import { bumpGameVersion } from "../persistence/games";
import { loadWorldByGame } from "../persistence/worlds";
import { combatReadoutOf } from "../values/readout";
import { recordStatusEffectRemoval } from "./removal";

/**
 * 一条状态效果的 tick 结果。
 *
 * `applied` 为 false 表示这条效果到期被清除，没有进入处理器；永久效果的
 * `durationBefore/After` 都是 -1。
 */
export type StatusEffectTick = {
  statusEffectKey: string;
  statusEffectName: string;
  /** 规则文本：`agent` 效果到期的那一回合仍要交给推理端执行一次。 */
  content: string;
  mode: StatusEffectMode;
  durationBefore: number;
  durationAfter: number;
  applied: boolean;
  expired: boolean;
  /** 静态效果会带出这次 tick 前后的生命值；只有时长维护的效果不带。 */
  hpBefore?: number;
  hpAfter?: number;
  /** 这条效果参不参与外观；`appearanceNeedsUpdate` 只认这一类。 */
  inAppearance: boolean;
};

export type StatusEffectTickResult = {
  actorId: string;
  actorName: string;
  /** 回合结束时 actor 已死亡时不结算，数组为空。 */
  alive: boolean;
  ticks: StatusEffectTick[];
};

export type StatusEffectTickOptions = {
  trace?: TraceContext;
  logger?: Logger;
  /** 测试注入固定时间；运行时使用当前时间。 */
  now?: Date;
};

/**
 * actor 回合后的状态效果结算。
 *
 * 时长语义：`-1` 永久；`0` 在下一次 tick 直接清除；`>0` 先经过 ops，再递减，减到 0
 * 时从 actor 行移除。没有 `ops` 的静态效果只维护时长；`agent` 效果另走结算回合。
 *
 * 读-改-写在一个事务里，并锁住 actor 行；同一 actor 的并发回合不会互相覆盖。
 * actor 在动作回合里死亡时不结算——尸体上的剩余时长没有后续意义。
 */
export async function tickActorStatusEffects(
  db: Database,
  gameId: string,
  actorId: string,
  options: StatusEffectTickOptions = {},
): Promise<StatusEffectTickResult> {
  const now = options.now ?? new Date();
  const result = await db.transaction(async (tx) => {
    const actor = await loadActorForUpdate(tx, actorId);
    if (!actor) {
      throw new GameError("not_found", `actor 不存在: ${actorId}`);
    }
    if (actor.hp <= 0) {
      return { actorId, actorName: actor.name, alive: false, ticks: [] };
    }

    const world = await loadWorldByGame(tx, gameId);
    const wearer = await wearerView(tx, actor);
    const stats = combatReadoutOf(wearer, world?.gameplayRules ?? undefined).stats;
    const ticks: StatusEffectTick[] = [];
    const remaining: StatusEffect[] = [];
    let changed = false;
    let alive = true;

    for (const statusEffect of actor.statusEffects) {
      const before = statusEffectDuration(statusEffect);
      if (before === 0) {
        ticks.push(tickOf(statusEffect, before, 0, false));
        changed = true;
        if (alive) {
          await recordStatusEffectRemoval(tx, {
            gameId,
            stageId: actor.stageId,
            actor: { id: actor.id, name: actor.name },
            statusEffect,
            ...(options.trace ? { trace: options.trace } : {}),
          });
        }
        continue;
      }

      const after = before === PERMANENT_STATUS_EFFECT_DURATION ? before : before - 1;
      const tick = tickOf(statusEffect, before, after, true);
      // 静态 DOT/HOT 和时长维护在同一个事务里：扣血/回血与递减要么一起成功，要么一起失败。
      if (alive) {
        for (const op of statusEffect.ops ?? []) {
          const impact =
            op.kind === "damage"
              ? await damageActor(tx, actorId, op.damageAmount, now)
              : await healActor(tx, actorId, op.healAmount, now, stats);
          if (impact.status === "applied") {
            tick.hpBefore ??= impact.row.hp;
            tick.hpAfter = impact.remainingHp;
            alive = impact.remainingHp > 0;
          } else if (impact.status === "already-dead" || impact.status === "death-declared") {
            alive = false;
          }
        }
      }
      ticks.push(tick);
      if (after === 0) {
        changed = true;
        if (alive) {
          await recordStatusEffectRemoval(tx, {
            gameId,
            stageId: actor.stageId,
            actor: { id: actor.id, name: actor.name },
            statusEffect,
            ...(options.trace ? { trace: options.trace } : {}),
          });
        }
        continue;
      }
      remaining.push(
        after === statusEffect.duration ? statusEffect : { ...statusEffect, duration: after },
      );
      if (after !== statusEffect.duration) {
        changed = true;
      }
    }

    if (changed) {
      await setActorStatusEffects(tx, actorId, remaining, now);
      await bumpGameVersion(tx, gameId, now);
    }
    return { actorId, actorName: actor.name, alive, ticks };
  });

  for (const tick of result.ticks) {
    await traceEvent(options.trace, {
      event: "phase",
      name: "status-effect",
      status: "ok",
      actorName: result.actorName,
      detail: tick,
    });
    const hp =
      tick.hpBefore === undefined ? "" : ` HP ${tick.hpBefore} -> ${tick.hpAfter ?? tick.hpBefore}`;
    options.logger?.debug(
      `状态效果结算: ${result.actorName} / ${tick.statusEffectName} ${tick.durationBefore} -> ${tick.durationAfter}${hp}`,
      { gameId, actorId, ...tick },
    );
  }
  return result;
}

export type StatusEffectPhaseResult =
  | { ok: true; status: StatusEffectTickResult }
  | { ok: false; reason: string };

/**
 * 回合后结算的容错入口：动作已经落账，状态效果时长维护失败只记轨迹与告警，
 * 不能把已经发生的回合反过来判成失败；原因交回调用方进结果面的缺口。
 */
export async function runStatusEffectPhase(
  db: Database,
  gameId: string,
  actorId: string,
  options: StatusEffectTickOptions = {},
): Promise<StatusEffectPhaseResult> {
  try {
    return { ok: true, status: await tickActorStatusEffects(db, gameId, actorId, options) };
  } catch (error) {
    const reason = describeError(error);
    await traceEvent(options.trace, {
      event: "phase",
      name: "status-effect",
      status: "failed",
      detail: { reason },
    });
    options.logger?.warn("状态效果结算失败", error);
    return { ok: false, reason };
  }
}

function tickOf(
  statusEffect: StatusEffect,
  durationBefore: number,
  durationAfter: number,
  applied: boolean,
): StatusEffectTick {
  return {
    statusEffectKey: statusEffect.key,
    statusEffectName: statusEffect.name,
    durationBefore,
    durationAfter,
    applied,
    expired: durationAfter === 0,
    content: statusEffect.content,
    mode: statusEffectMode(statusEffect),
    inAppearance: statusEffectParticipatesInAppearance(statusEffect),
  };
}

/**
 * 这次结算之后要不要重算外观：参与外观的那条被清掉才算。
 *
 * 只回答「要不要重算」，不回答是哪一格输入变的——将来外观的分量多了，这个判断照样成立。
 * 纯数值变化与时长递减都不算：可见文本里没有时长，key 不会变，重算只会白花一次调用。
 * 人已经死了也不算：尸体外观归死亡管线，不能按活人公式再渲染一遍。
 */
export function appearanceNeedsUpdate(result: StatusEffectTickResult): boolean {
  if (!result.alive) {
    return false;
  }
  return result.ticks.some((tick) => tick.inAppearance && (!tick.applied || tick.expired));
}

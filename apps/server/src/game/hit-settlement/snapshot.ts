import type { DamageMode } from "@ai-trpg/engine/rule-slots/plugins/actor-damage";
import { wearerView } from "../lookup";
import type { ActorRow, Executor } from "../persistence/rows";
import { combatReadoutOf } from "../values/readout";
import type { RuleSnapshot } from "../values/rule-snapshot";
import type { HitActorSnapshot, HitItemSnapshot, HitRole } from "./types";

/**
 * 全仓唯一同时读 `wearerView` 与 `actor.hp` 的地方。
 *
 * 生成规则只有一处差异：`mode` 决定角色终值 damage 吃不吃装备终值；两种模式同形，下游不 care。
 */

export type BuildHitActorSnapshotInput = {
  executor: Executor;
  actor: ActorRow;
  role: HitRole;
  mode: DamageMode;
  /** 动作发生前的隐匿状态；必须在现身之前取值。 */
  concealed: boolean;
  /** 本次冻结的规则；生成 damage 时不能回退全局常量。 */
  rules: RuleSnapshot;
  /** 本次拿来动手的道具；`armed` 且未在槽里时才补它的终值。 */
  instrument?: HitItemSnapshot;
};

export async function buildHitActorSnapshot(
  input: BuildHitActorSnapshotInput,
): Promise<HitActorSnapshot> {
  const wearer = await wearerView(input.executor, input.actor);
  const readout = combatReadoutOf(wearer, input.rules.switches, {
    mode: input.mode,
    ...(input.mode === "armed" && input.instrument ? { instrument: input.instrument } : {}),
  });

  return {
    role: input.role,
    actorId: input.actor.id,
    name: input.actor.name,
    stats: readout.stats,
    hp: input.actor.hp,
    concealed: input.concealed,
    deathDeclared: input.actor.deathDeclaredAt !== null,
  };
}

import type { TraceContext } from "../../debug/trace";
import { applyHitSettlement } from "../hit-settlement/apply";
import { settleHit } from "../hit-settlement/settle";
import { buildHitActorSnapshot } from "../hit-settlement/snapshot";
import type { HitItemSnapshot, HitOutcome, HitResult } from "../hit-settlement/types";
import type { AddressLookup } from "../kernel/addressing/projection";
import type { AffixStaticEntry, AffixTriggerKind } from "../kernel/affixes";
import type { ActorRow, ActorWithStageRow, Executor, StageRow } from "../persistence/rows";
import type { RuleSnapshot } from "../values/rule-snapshot";

/**
 * 道具动作的结算入口：生成快照 → `settleHit` → `applyHitSettlement`。
 *
 * `strike` / `use` / `fit` 走这里，差异只有触发名与目标形态；
 * `cleave` 需要共享发起者快照，多目标直接调底层三步。
 */

export type ApplyItemActionInput = {
  executor: Executor;
  gameId: string;
  stage: StageRow;
  actorRow: ActorWithStageRow;
  item: HitItemSnapshot;
  action: AffixTriggerKind;
  target?: ActorRow;
  targetAnchor?: string;
  targetScenery?: string;
  now: Date;
  address: AddressLookup;
  rules: RuleSnapshot;
  ambush?: boolean;
  /** 动作发生前的隐匿状态；省略时退回 `ambush`。 */
  concealed?: boolean;
  trace?: TraceContext;
};

export type ApplyItemActionResult = {
  feedback: string;
  staticEntry: AffixStaticEntry;
  hit?: HitResult;
};

export async function applyItemAction(input: ApplyItemActionInput): Promise<ApplyItemActionResult> {
  const ambush = input.ambush ?? false;
  const initiator = await buildHitActorSnapshot({
    executor: input.executor,
    actor: input.actorRow.actor,
    role: "initiator",
    mode: "armed",
    concealed: input.concealed ?? ambush,
    rules: input.rules,
    instrument: input.item,
  });
  const affected = input.target
    ? await buildHitActorSnapshot({
        executor: input.executor,
        actor: input.target,
        role: "affected",
        mode: "armed",
        concealed: false,
        rules: input.rules,
      })
    : undefined;

  const outcome = settleHit({
    action: input.action,
    initiator,
    ...(affected ? { affected } : {}),
    item: input.item,
    rules: input.rules,
    ambush,
  });
  const applied = await applyHitSettlement({
    executor: input.executor,
    gameId: input.gameId,
    stage: input.stage,
    address: input.address,
    now: input.now,
    action: input.action,
    itemName: input.item.name,
    initiator,
    ...(affected ? { affected } : {}),
    ...(input.targetAnchor ? { targetAnchor: input.targetAnchor } : {}),
    ...(input.targetScenery ? { targetScenery: input.targetScenery } : {}),
    outcome,
    ...(input.trace ? { trace: input.trace } : {}),
  });

  return {
    feedback: applied.feedback,
    staticEntry: applied.staticEntry,
    ...(applied.hit ? { hit: applied.hit } : {}),
  };
}

/** 肉搏：同一条结算，只把发起者的生成规则换成 unarmed。 */
export async function applyUnarmedAction(input: {
  executor: Executor;
  gameId: string;
  stage: StageRow;
  actorRow: ActorWithStageRow;
  target: ActorRow;
  now: Date;
  address: AddressLookup;
  rules: RuleSnapshot;
  ambush?: boolean;
  trace?: TraceContext;
}): Promise<{ feedback: string; outcome: HitOutcome; hit?: HitResult }> {
  const ambush = input.ambush ?? false;
  const initiator = await buildHitActorSnapshot({
    executor: input.executor,
    actor: input.actorRow.actor,
    role: "initiator",
    mode: "unarmed",
    concealed: ambush,
    rules: input.rules,
  });
  const affected = await buildHitActorSnapshot({
    executor: input.executor,
    actor: input.target,
    role: "affected",
    mode: "armed",
    concealed: false,
    rules: input.rules,
  });
  const outcome = settleHit({
    action: "brawl",
    initiator,
    affected,
    rules: input.rules,
    ambush,
  });
  const applied = await applyHitSettlement({
    executor: input.executor,
    gameId: input.gameId,
    stage: input.stage,
    address: input.address,
    now: input.now,
    action: "brawl",
    initiator,
    affected,
    outcome,
    ...(input.trace ? { trace: input.trace } : {}),
  });

  return {
    feedback: applied.feedback,
    outcome,
    ...(applied.hit ? { hit: applied.hit } : {}),
  };
}

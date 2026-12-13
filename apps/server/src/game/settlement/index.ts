/**
 * 一次命中动作的结算：快照 → 判定 → 落账 → 见证。
 *
 * 出数在 `settle`（逐条效果），写库与写观察在 `apply` 与 `witness`，数值口径来自
 * `../values` 与 `@ai-trpg/engine/rules`。一次 actor 计划的解析与事务边界不在这里，归 `../settle-plan`；
 * 分工见 `docs/numbers.md`。
 */
export {
  type ApplyItemActionInput,
  type ApplyItemActionResult,
  applyItemAction,
  applyUnarmedAction,
} from "./action";
export { type ApplySettlementInput, type ApplySettlementResult, applySettlement } from "./apply";
export { resolveRules } from "./resolved-rules";
export { settle, settleAdditionalDamage } from "./settle";
export { type BuildActorSnapshotInput, buildActorSnapshot, type SnapshotMode } from "./snapshot";
export type {
  ActorSnapshot,
  HpEffect,
  ItemSnapshot,
  ResolvedRules,
  SettlementHitResult,
  SettlementInput,
  SettlementOutcome,
  SettlementRole,
  SettlementWitness,
} from "./types";
export {
  type AppendWitnessInput,
  appendWitnessEvent,
  assertWitnessTargetMatches,
  renderWitness,
  type WitnessEvent,
  type WitnessTarget,
} from "./witness";

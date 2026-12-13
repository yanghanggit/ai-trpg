export type { PendingDeath } from "../../persistence/deaths";
export { buildDeathConditionInput, refreshDeathConditions } from "./death-conditions";
export {
  applyDeathWork,
  type DeathWorkOptions,
  type DeathWorkResult,
  deathFailureText,
  finishCorpse,
  settleDeclaredDeath,
} from "./finish";
export {
  type DeathActionTrigger,
  type DeathBatchOptions,
  type DeathBatchResult,
  settleDeathsForAction,
} from "./register";
export {
  type CorpseOptions,
  type CorpseSettlement,
  type DeathSettlementOptions,
  declareDeathSafely,
  prepareDeathsToSettle,
  settleCorpse,
} from "./settle";
export { declareIntoTask } from "./task";

export type { PendingDeath } from "../../persistence/deaths";
export { buildDeathConditionInput, refreshDeathConditions } from "./death-conditions";
export {
  type DeathActionTrigger,
  type DeathBatchOptions,
  type DeathBatchResult,
  settleDeathsForAction,
} from "./register";
export {
  type DeathArtifactResult,
  type DeathSettlementOptions,
  deathTaskError,
  declareDeathSafely,
  prepareDeathsToSettle,
  settleDeath,
  settleDeathArtifacts,
} from "./settle";

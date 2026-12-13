export type { PendingDeath } from "../../persistence/deaths";
export { buildDeathConditionInput, refreshDeathConditions } from "./death-conditions";
export {
  applyDeathWork,
  type DeathWorkOptions,
  type DeathWorkResult,
  type DeclaredDeath,
  deathFailureText,
  finishCorpse,
  finishDeclaredDeaths,
  type SettleDeclaredOptions,
  settleDeclaredDeath,
} from "./finish";
export {
  type DeathActionTrigger,
  type DeathDeclareResult,
  declareDeathsForAction,
} from "./register";
export {
  type CorpseOptions,
  type CorpseSettlement,
  type DeathDeclareOptions,
  declareDeathSafely,
  prepareDeathsToSettle,
  settleCorpse,
} from "./settle";
export { declareIntoTask } from "./task";

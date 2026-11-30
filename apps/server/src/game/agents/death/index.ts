export type { PendingDeath } from "../../persistence/deaths";
export {
  buildCorpseAppearanceInput,
  type CorpseAppearanceInput,
  refreshCorpseAppearance,
} from "./corpse-appearance";
export { buildDropInput, type DropOptions, type DropOutcome, dropCorpseMaterials } from "./drop";
export { buildDropMaterialsTool, parseDrops } from "./drop-materials";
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
  scanDeathsToSettle,
  settleDeath,
  settleDeathArtifacts,
} from "./settle";

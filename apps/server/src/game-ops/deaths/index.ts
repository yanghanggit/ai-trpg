export {
  type DeathDispatch,
  type DeathSettleOptions,
  type DeathTurnResult,
  settleDeathsAfterTurn,
} from "./after-turn";
export {
  type DeathDeclareOptions,
  type DeathDeclareResult,
  type DeathDeclareTrigger,
  type DeclaredDeaths,
  declareDeaths,
  declareDeathsAfterAction,
  declareDeathsAndEnqueue,
} from "./declare";
export {
  CORPSE_JOB,
  CORPSE_QUEUE,
  type CorpseJobDeps,
  type CorpseJobPayload,
  type CorpseJobResult,
  corpseJobDefinition,
  corpseSerializationKey,
  enqueueCorpseJob,
  enqueueCorpseTasks,
} from "./jobs";
export { listCorpseTasksOp } from "./list";
export { type SettledCorpse, settlePendingCorpses } from "./repair";
export {
  applyCorpseSettlement,
  type CorpseSettlement,
  corpseFailureText,
  type DeclaredDeath,
} from "./report";
export { type CorpseTaskOptions, settleCorpsePhases, settleDeclaredDeaths } from "./task";

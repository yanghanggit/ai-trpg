export { type DeathDispatch, type DeathTurnResult, settleDeathsAfterTurn } from "./after-turn";
export {
  type DeathDeclareOptions,
  type DeathDeclareResult,
  type DeathDeclareTrigger,
  declareDeathsAfterAction,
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
export { declareDeathsAndEnqueue, settleDeaths } from "./maintenance";
export {
  applyDeathWork,
  type DeathWork,
  type DeclaredDeath,
  deathFailureText,
} from "./report";
export { type CorpseTaskOptions, settleCorpseTask, settleDeclaredDeaths } from "./task";

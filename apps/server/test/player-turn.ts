import type { Database } from "../src/db/pool";
import { type PlayerActionOptions, type PlayerActionRequest, submitPlayerTurn } from "../src/game";
import type { ActorTurnResult } from "../src/game/kernel/types";

/** 一条动作一回合：直接落账，不跑落账之后的结算。 */
export function playerTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  action: PlayerActionRequest,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(db, gameRef, actorRef, { actions: [action] }, options);
}

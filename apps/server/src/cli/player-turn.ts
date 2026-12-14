/** 玩家动作在命令行里的回合形状：一条动作就是一个回合。 */

import type { PlayerActionRequest, PlayerTurnRequest } from "../game/player/request";

export function turnOf(action: PlayerActionRequest): PlayerTurnRequest {
  return { actions: [action] };
}

import type { GameView } from "../../features/games/useGameView";

type StageActor = GameView["stage"]["actors"][number];

/**
 * 卡面与面板上写的那个人：`#3 掌柜的`。
 *
 * 编号永远在，名字未必是真名——两个一起写才分得清「这是谁」与「我把他当作谁」。
 * 还没认出来时名字就是编号本身，只写一次。
 */
export function actorLabel(actor: Pick<StageActor, "handle" | "name">): string {
  return actor.name === actor.handle ? actor.handle : `${actor.handle} ${actor.name}`;
}

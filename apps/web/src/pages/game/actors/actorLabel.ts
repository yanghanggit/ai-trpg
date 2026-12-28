import { labeledActorName } from "../../../features/games/actorName";
import type { GameView } from "../../../features/games/useGameView";

/** 投影里的一位在场者（含自己）：卡面、面板与画布都读它。 */
export type StageActor = GameView["stage"]["actors"][number];

/** 卡面与面板上写的那个人：`掌柜的#3`；序号永远在，名字是观察者称呼或未命名者。 */
export function actorLabel(
  actor: Pick<StageActor, "signatureSeq" | "name">,
  trueName?: string | null,
): string {
  return labeledActorName(actor, trueName);
}

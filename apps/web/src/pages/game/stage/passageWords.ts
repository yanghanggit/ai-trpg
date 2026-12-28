import { stageTargetLabel } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";

type Passage = GameView["stage"]["anchors"][number]["passages"][number];

/**
 * 一条联通的两种说法：通向哪儿、此刻通不通。
 *
 * 画布上的卡片、锚点浮窗与地图说的都是同一件事，所以措辞只在这里改一次。
 * 攒下的那一趟怎么说在 `features/turns/turnWords.ts`。
 */
export function passageTarget(
  passage: Pick<Passage, "name" | "displayLabel" | "stageSeq">,
  trueName: string | null = null,
): string {
  // 名字只去过那头才有；调试真名由调用方补，关着写展示占位。
  return stageTargetLabel(passage, trueName);
}

export function passageState(passage: Pick<Passage, "passage">): string {
  return passage.passage === "open" ? "通着" : "封着";
}

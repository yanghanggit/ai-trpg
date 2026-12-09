import type { GameView } from "../../../features/games/useGameView";

type Passage = GameView["stage"]["anchors"][number]["passages"][number];

/**
 * 一条联通的两种说法：通向哪儿、此刻通不通。
 *
 * 画布上的卡片、锚点浮窗与地图说的都是同一件事，所以措辞只在这里改一次。
 * 攒下的那一趟怎么说在 `features/turns/turnWords.ts`。
 */
export function passageTarget(passage: Pick<Passage, "name" | "ref">): string {
  // 名字只去过那头才有；没去过就写编号，与出口、走过的舞台同一套写法。
  return passage.name ?? passage.ref;
}

export function passageState(passage: Pick<Passage, "passage">): string {
  return passage.passage === "open" ? "通着" : "封着";
}

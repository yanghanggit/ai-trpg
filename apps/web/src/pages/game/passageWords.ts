import type { GameView } from "../../features/games/useGameView";
import type { PlannedMove } from "./stage/stageView";

type Passage = GameView["stage"]["anchors"][number]["passages"][number];

/**
 * 一条联通的两种说法：通向哪儿、此刻通不通。
 *
 * 画布上的卡片、锚点浮窗与地图说的都是同一件事，所以措辞只在这里改一次。
 */
export function passageTarget(passage: Pick<Passage, "name" | "ref">): string {
  // 名字只去过那头才有；没去过就写编号，与出口、走过的舞台同一套写法。
  return passage.name ?? passage.ref;
}

export function passageState(passage: Pick<Passage, "passage">): string {
  return passage.passage === "open" ? "通着" : "封着";
}

/**
 * 键上写这一趟去哪儿：目的地，不是门。
 *
 * 「店门」只是路径——那头还没名字时，能说的就是它的编号。
 */
export function moveLabel(move: PlannedMove): string {
  return `去 ${move.name ?? move.ref}`;
}

/** 门退到第二行：从哪扇门出去。它不进键上那句主语。 */
export function moveRoute(move: PlannedMove): string {
  return `从${move.door}出去`;
}

/** 键上方那句悬停说明：同一件事，多一个「这一下结束本回合」。 */
export function moveHint(move: PlannedMove): string {
  return `${moveRoute(move)}，走到${move.name ?? move.ref}，结束本回合`;
}

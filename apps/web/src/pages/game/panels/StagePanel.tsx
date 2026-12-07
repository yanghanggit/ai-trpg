import type { GameView } from "../../../features/games/useGameView";

type Stage = GameView["stage"];

/**
 * 「舞台」浮窗：环境全文。
 *
 * 地图节点只放摘要（多出几行就裁掉），全文放回这里。出口不在这里重复：
 * 画布切到「世界」时那张已知地图已经把能去哪、通不通、编号多少都说完了。
 */
export default function StagePanel({ stage }: { stage: Stage }) {
  return <p className="prose">{stage.environment}</p>;
}

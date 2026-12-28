import { labeledStageName } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import ActorSheet from "../actors/ActorSheet";
import { ActorPortraitCard } from "../actors/Portrait";

type Stage = GameView["stage"];

/**
 * 「舞台」详情：环境全文。
 *
 * 地图节点只放摘要（多出几行就裁掉），全文放回这里。出口不在这里重复：
 * 画布切到「世界」时那张已知地图已经把能去哪、通不通、舞台序号多少都说完了。
 *
 * 与角色、交互点、道具用同一块面板、同一套尺寸——点哪个都不跳。同层详情，
 * 不是原生 dialog：压在画布上，手牌照旧点得动。
 */
export default function StagePanel({ stage, onClose }: { stage: Stage; onClose: () => void }) {
  const label = labeledStageName(stage);
  return (
    <ActorSheet
      kind="舞台"
      name={label}
      note="舞台详情"
      onClose={onClose}
      side={<ActorPortraitCard name={label} />}
    >
      <p className="prose">{stage.environment}</p>
    </ActorSheet>
  );
}

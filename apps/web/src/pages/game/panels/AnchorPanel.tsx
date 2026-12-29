import type { GameView } from "../../../features/games/useGameView";
import { ActorPortraitCard } from "../actors/Portrait";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 「锚点」浮窗：这东西是什么。
 *
 * 与角色、道具详情同一块面板、同一套尺寸——换着点也不跳。它是同层详情，不是原生
 * dialog：压在画布上，手牌照旧点得动，点面板外面就收起来。
 *
 * 上面放着什么**不写在这里**：画布上已经摊在锚点卡旁的屉里，点其中一张就看那件。
 * 这里只说这东西自己是什么样；连通的事归通路。
 */
export default function AnchorPanel({ anchor, onClose }: { anchor: Anchor; onClose: () => void }) {
  return (
    <section className="actor-detail" role="dialog" aria-label={anchor.name}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">交互点</span>
        <h2 className="actor-detail__name">{anchor.name}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          <p className="prose">
            <strong>外观</strong>：<span>{anchor.look}</span>
          </p>
          {anchor.situation === undefined ? null : (
            <p className="prose">
              <strong>现状</strong>：<span>{anchor.situation}</span>
            </p>
          )}
        </div>
        <div className="detail-side">
          <ActorPortraitCard name={anchor.name} />
        </div>
      </div>
    </section>
  );
}

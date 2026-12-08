import type { GameView } from "../../../features/games/useGameView";
import { initialOf } from "../initialOf";
import AnchorItems from "./AnchorItems";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 压在锚点上的那一摞：画布只画得下最上面那张，这里把底下的也摊开。
 *
 * 与人物、锚点、道具详情同一块面板、同一套尺寸——点哪个都不跳。同层详情，不是原生
 * dialog：压着画布，手牌照旧能动，点面板外面就收起来。点其中一张再叠一层道具详情，
 * 关掉它退回来还是这份清单。
 */
export default function AnchorItemsPanel({
  anchor,
  onOpenItem,
  onClose,
}: {
  anchor: Anchor;
  onOpenItem: (anchor: Anchor, item: Anchor["items"][number]) => void;
  onClose: () => void;
}) {
  return (
    <section className="actor-detail" role="dialog" aria-label={anchor.label}>
      {/* 这里只可能是陈设：通道口不承载道具，内容校验会拒绝，画布也就不会给它画一摞。 */}
      <header className="actor-detail__head">
        <span className="actor-detail__kind">陈设</span>
        <h2 className="actor-detail__name">{anchor.label}</h2>
        <span className="actor-detail__label">{anchor.items.length} 件</span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          <AnchorItems anchor={anchor} onOpenItem={onOpenItem} />
        </div>
        <div className="detail-side">
          <div className="detail-art" role="img" aria-label="立绘预留">
            <span className="detail-art__initial">{initialOf(anchor.label)}</span>
            <span className="detail-art__kind">陈设</span>
            <span className="detail-art__name">{anchor.label}</span>
            <span className="detail-art__note">立绘预留</span>
          </div>
        </div>
      </div>
    </section>
  );
}

import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { GameView } from "../../../features/games/useGameView";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 屋里的锚点：一张交互点卡；有道具时卡右侧挂一只屉，道具单行排开。
 *
 * 点卡开锚点详情；每张道具卡各自开那件的详情。空锚点只有卡。
 * 位置由 `layoutStage` 给的是卡中心；屉由 CSS 贴在卡右侧、纵向居中。
 */
export default function AnchorCard({
  anchor,
  style,
  dragging,
  onPointerDown,
  onOpenAnchor,
  onOpenItem,
}: {
  anchor: Anchor;
  style: CSSProperties;
  /** 正在拖这张卡：屉跟着走，卡面留一个拿起来的投影。 */
  dragging: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenAnchor: (anchor: Anchor) => void;
  onOpenItem: (anchor: Anchor, item: Anchor["items"][number]) => void;
}) {
  const items = anchor.items;

  return (
    <div className="anchor-group" style={style}>
      <button
        type="button"
        className={dragging ? "card anchor-card anchor-card--dragging" : "card anchor-card"}
        aria-label={
          items.length === 0
            ? `交互点 ${anchor.label} · 空着`
            : `交互点 ${anchor.label} · 上面 ${items.length} 件`
        }
        onPointerDown={onPointerDown}
        onClick={() => onOpenAnchor(anchor)}
      >
        <span className="card__kind">交互点</span>
        <span className="card__title">{anchor.label}</span>
        {items.length === 0 ? <span className="anchor-card__empty">空着</span> : null}
      </button>

      {items.length === 0 ? null : (
        <div className="anchor-tray">
          {items.map((item) => (
            <button
              key={item.name}
              type="button"
              className="card anchor-tray__item"
              aria-label={`${item.kindLabel} ${item.name} · 放在${anchor.label}上`}
              onClick={() => onOpenItem(anchor, item)}
            >
              <span className="card__kind">{item.kindLabel}</span>
              <span className="card__title">{item.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

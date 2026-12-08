import type { GameView } from "../../../features/games/useGameView";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 锚点上放着的东西：一件一张卡，与背包同一种卡面，点一张就看那件的详情。
 *
 * 画布上只画得下最上面那张；要看全（尤其是压成一小摞时），入口都是这里。
 * 只有真有几件才排几件——它是一份清单，不为「格子数整齐」留白。
 * 卡面只写种类与名字：描写留在点开的那一层，清单里排着读反而看不过来。
 */
export default function AnchorItems({
  anchor,
  onOpenItem,
}: {
  anchor: Anchor;
  onOpenItem: (anchor: Anchor, item: Anchor["items"][number]) => void;
}) {
  // 画布只在压着不止一张时才开到这里，空清单走不到；留着是给「清单」这件组件自己的完整性。
  if (anchor.items.length === 0) {
    return <p className="muted">上面没东西。</p>;
  }
  return (
    <ul className="anchor-items">
      {anchor.items.map((item) => (
        <li key={item.name}>
          <button
            type="button"
            className="slot slot--action"
            onClick={() => onOpenItem(anchor, item)}
          >
            <span className="slot__kind">{item.kindLabel}</span>
            <span className="slot__name">{item.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

import { useDraggable } from "@dnd-kit/core";
import { CardFace } from "./CardFace";
import { type Card, cardLabel } from "./card";
import { useTapOrDrag } from "./useTapOrDrag";

/**
 * 手牌上的一张牌（今天只有道具）。
 *
 * 整张卡既是按钮，也是拖拽源：按下后移动超过阈值才开始拖，原地松手仍然是点开详情。
 * 拖拽永远打开——整理牌不是行动，不该等自己的回合；只有拖到立绘区那一下才看回合。
 * `active` 是「它的详情正开着」：鼠标移开也保持上移，直到点开另一张或关掉详情。
 *
 * 这张卡自己不认识牌种：脸交给 `CardFace`，点开交给 `onOpen`，所以加动作牌时
 * 这一层不用改。
 */
export default function HandCard({
  card,
  active,
  onOpen,
}: {
  card: Card;
  active: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `hand:${card.id}`,
    data: { card },
  });
  const tap = useTapOrDrag();

  const classes = [
    "card",
    "card--item",
    "hand-card",
    active ? "hand-card--active" : "",
    isDragging ? "hand-card--dragging" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={classes}
      aria-label={cardLabel(card)}
      data-hand-card={card.id}
      onClick={() => {
        if (tap.tapped()) {
          onOpen();
        }
      }}
      {...attributes}
      {...listeners}
      onPointerDown={(event) => tap.press(event, listeners)}
      onPointerMove={tap.move}
    >
      <CardFace card={card} />
    </button>
  );
}

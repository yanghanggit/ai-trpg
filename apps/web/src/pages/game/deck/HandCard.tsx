import { useDraggable } from "@dnd-kit/core";
import { CardFace } from "./CardFace";
import { type Card, cardLabel } from "./card";
import { useTapOrDrag } from "./useTapOrDrag";

/**
 * 手牌上的一张牌：既能点开，也能拖。
 *
 * 拖拽不看回合——整理牌不是行动，只有落点才看（立绘区 = 穿上，容器里的道具 = 拾取）。
 * 动作牌与状态效果牌同样能拖：它们只能在第一行里换位，这一点由行那边管。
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
    `card--${card.type}`,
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

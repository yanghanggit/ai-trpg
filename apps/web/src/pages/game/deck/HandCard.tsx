import { useDraggable } from "@dnd-kit/core";
import { CardFace } from "./CardFace";
import { type Card, cardLabel } from "./card";
import { useTapOrDrag } from "./useTapOrDrag";

/**
 * 手牌上的一张牌：既能点开，也能拖。
 *
 * 拖拽不看回合——整理牌不是行动，只有拖到立绘区那一下才看；动作卡不进整理，所以不拖。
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
  const draggable = card.type === "item";
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `hand:${card.id}`,
    data: { card },
    disabled: !draggable,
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
      // 不记位移的牌不会把点击当成拖动吞掉。
      onPointerMove={draggable ? tap.move : undefined}
    >
      <CardFace card={card} />
    </button>
  );
}

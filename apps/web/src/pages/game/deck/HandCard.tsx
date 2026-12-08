import { useDraggable } from "@dnd-kit/core";
import type { GameView } from "../../../features/games/useGameView";
import { ItemCardFace } from "./ItemCard";
import { useTapOrDrag } from "./useTapOrDrag";

type Item = GameView["viewer"]["items"][number];

/**
 * 手牌上的一张道具卡。
 *
 * 整张卡既是按钮，也是拖拽源：按下后移动超过阈值才开始拖，原地松手仍然是点开详情。
 * 拖拽永远打开——整理牌不是行动，不该等自己的回合；只有拖到立绘区那一下才看回合。
 * `active` 是「它的详情正开着」：鼠标移开也保持上移，直到点开另一张或关掉详情。
 *
 * 手牌里只有道具：主角是舞台画布上的一张卡，不在这里。
 */
export default function HandCard({
  cardId,
  item,
  label,
  active,
  onOpen,
}: {
  cardId: string;
  item: Item;
  label: string;
  active: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `hand:${cardId}`,
    data: { cardId, item },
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
      aria-label={label}
      data-hand-card={cardId}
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
      <ItemCardFace item={item} />
    </button>
  );
}

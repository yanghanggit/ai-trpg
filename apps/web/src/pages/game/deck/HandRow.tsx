import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../../features/games/useGameView";
import { DRAG_PLACEHOLDER_ID, HAND_ROW_DROP_ID } from "./deck";
import HandCard from "./HandCard";
import { ItemCardFace } from "./ItemCard";

type Item = GameView["viewer"]["items"][number];

/**
 * 手牌这一行：横向滚动的列表，同时是拖拽落点。
 *
 * 落点得在 `DndContext` 子树里注册，所以它单独成组件。
 */
export default function HandRow({
  rowRef,
  cards,
  itemsByName,
  activeHandId,
  dragCard,
  dragSize,
  receivingWorn,
  onOpenCard,
}: {
  rowRef: { current: HTMLUListElement | null };
  cards: readonly string[];
  itemsByName: Map<string, Item>;
  activeHandId: string | null;
  dragCard: { cardId: string; item?: Item } | null;
  dragSize: { width: number; height: number } | null;
  /** 身上的一件正被拖着：这一行就是它的去处，先把落点点亮。 */
  receivingWorn: boolean;
  onOpenCard: (name: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: HAND_ROW_DROP_ID });
  /** 同一个 `<ul>` 既给泡泡量位置，也给 dnd 当落点。 */
  const setRef = (node: HTMLUListElement | null) => {
    rowRef.current = node;
    setNodeRef(node);
  };
  const classes = [
    "board__row",
    isOver ? "board__row--over" : "",
    receivingWorn ? "board__row--drop-target" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <ul className={classes} ref={setRef}>
      {cards.length === 0 ? (
        <li className="board__cell board__cell--empty">这一行还没有牌</li>
      ) : (
        cards.map((id) => {
          if (id === DRAG_PLACEHOLDER_ID) {
            return (
              <li key={id} className="board__cell">
                <div
                  className="card card--item hand-card hand-ghost"
                  aria-hidden="true"
                  style={dragSize ?? undefined}
                >
                  {dragCard?.item === undefined ? null : <ItemCardFace item={dragCard.item} />}
                </div>
              </li>
            );
          }
          const item = itemsByName.get(id);
          return item === undefined ? null : (
            <li key={id} className="board__cell">
              <HandCard
                cardId={id}
                item={item}
                label={`${item.kindLabel} ${item.name}`}
                active={activeHandId === id}
                onOpen={() => onOpenCard(id)}
              />
            </li>
          );
        })
      )}
    </ul>
  );
}

import { useDroppable } from "@dnd-kit/core";
import { CardFace } from "./CardFace";
import type { Card } from "./card";
import { DRAG_PLACEHOLDER_ID, HAND_ROW_DROP_ID } from "./deck";
import HandCard from "./HandCard";

/**
 * 手牌这一行：横向滚动的列表，同时是拖拽落点。
 *
 * 落点得在 `DndContext` 子树里注册，所以它单独成组件。行里存的是 id（与牌库同一份），
 * 画的时候按 id 取回整张牌；一张牌长什么样由 `HandCard` 里的 `CardFace` 决定。
 */
export default function HandRow({
  rowRef,
  ids,
  cardsById,
  ghost,
  activeId,
  dragSize,
  receivingWorn,
  onOpenCard,
}: {
  rowRef: { current: HTMLUListElement | null };
  /** 这一行此刻的卡片 id，顺序就是看到的顺序。 */
  ids: readonly string[];
  cardsById: ReadonlyMap<string, Card>;
  /** 正被拖着的那张牌：行里的占位画它的脸。 */
  ghost: Card | null;
  /** 详情开着的那一张的 id，卡面保持抬起。 */
  activeId: string | null;
  dragSize: { width: number; height: number } | null;
  /** 身上的一件正被拖着：这一行就是它的去处，先把落点点亮。 */
  receivingWorn: boolean;
  onOpenCard: (card: Card) => void;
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
      {ids.length === 0 ? (
        <li className="board__cell board__cell--empty">这一行还没有牌</li>
      ) : (
        ids.map((id) => {
          if (id === DRAG_PLACEHOLDER_ID) {
            return (
              <li key={id} className="board__cell">
                <div
                  className={`card card--${ghost?.type ?? "item"} hand-card hand-ghost`}
                  aria-hidden="true"
                  style={dragSize ?? undefined}
                >
                  {ghost === null ? null : <CardFace card={ghost} />}
                </div>
              </li>
            );
          }
          const card = cardsById.get(id);
          return card === undefined ? null : (
            <li key={id} className="board__cell">
              <HandCard card={card} active={activeId === id} onOpen={() => onOpenCard(card)} />
            </li>
          );
        })
      )}
    </ul>
  );
}

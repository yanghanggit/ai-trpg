import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import Dialog from "../Dialog";
import {
  DECK_ROW_DROP_PREFIX,
  DECK_ROW_MARKS,
  type DeckRows,
  resolveDrop,
  SELF_CARD_ID,
} from "./deck";
import ItemCard, { ItemCardFace } from "./ItemCard";
import SelfCard, { SelfCardFace } from "./SelfCard";

type Item = GameView["viewer"]["items"][number];
type ItemMap = Map<string, Item>;

/**
 * 我的牌：四个自由容器，卡片可以跨行拖动；「我」也是其中一张卡。
 *
 * 拖拽用 dnd-kit：手柄是拖动源，卡片本身仍是按钮（点击开本人/道具浮窗）。
 * 落点由 `resolveDrop` 翻成行与下标，真正的移动交给纯函数 `moveCard`。
 * 没有分类、没有固定「我」、没有底部说明；四行就是四个容器。
 */
export default function DeckDialog({
  view,
  rows,
  activeRow,
  onSelectRow,
  onMove,
  onOpenItem,
  onOpenSelf,
  onClose,
}: {
  view: GameView;
  rows: DeckRows;
  activeRow: number;
  onSelectRow: (row: number) => void;
  onMove: (name: string, toRow: number, toIndex: number) => void;
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
  onClose: () => void;
}) {
  const [activeName, setActiveName] = useState<string | null>(null);
  const items: ItemMap = new Map(view.viewer.items.map((item) => [item.name, item]));
  const activeItem = activeName === null ? undefined : items.get(activeName);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragStart(event: DragStartEvent) {
    setActiveName(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveName(null);
    if (event.over === null) {
      return;
    }
    const target = resolveDrop(rows, String(event.over.id));
    if (target === null) {
      return;
    }
    onMove(String(event.active.id), target.row, target.index);
    onSelectRow(target.row);
  }

  return (
    <Dialog title="我的牌" variant="deck" onClose={onClose}>
      <div className="deck">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveName(null)}
        >
          <div className="deck__rows">
            {rows.map((names, index) => (
              <DeckRow
                key={DECK_ROW_MARKS[index] ?? index}
                index={index}
                names={names}
                items={items}
                viewer={view.viewer}
                active={index === activeRow}
                onSelect={() => onSelectRow(index)}
                onOpenItem={onOpenItem}
                onOpenSelf={onOpenSelf}
              />
            ))}
          </div>
          <DragOverlay>
            {activeName === null ? null : activeName === SELF_CARD_ID ? (
              <div className="deck-overlay card card--self card--deck">
                <SelfCardFace name={view.viewer.name} />
              </div>
            ) : activeItem === undefined ? null : (
              <div className="deck-overlay card card--item card--deck">
                <ItemCardFace item={activeItem} />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </div>
    </Dialog>
  );
}

function DeckRow({
  index,
  names,
  items,
  viewer,
  active,
  onSelect,
  onOpenItem,
  onOpenSelf,
}: {
  index: number;
  names: readonly string[];
  items: ItemMap;
  viewer: GameView["viewer"];
  active: boolean;
  onSelect: () => void;
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${DECK_ROW_DROP_PREFIX}${index}` });
  const mark = DECK_ROW_MARKS[index] ?? String(index + 1);

  return (
    <section className={`deck-row${active ? " deck-row--active" : ""}`}>
      <button type="button" className="deck-row__head" onClick={onSelect}>
        <span className="deck-row__mark">{mark}</span>
        <span className="deck-row__count">{names.length}</span>
      </button>
      <div ref={setNodeRef} className={`deck-row__cards${isOver ? " deck-row__cards--over" : ""}`}>
        <SortableContext items={[...names]} strategy={horizontalListSortingStrategy}>
          {names.map((id) => (
            <DeckCard
              key={id}
              id={id}
              item={items.get(id)}
              viewer={viewer}
              onOpenItem={onOpenItem}
              onOpenSelf={onOpenSelf}
            />
          ))}
        </SortableContext>
        {names.length === 0 ? <p className="deck-row__empty">拖动卡片到这里</p> : null}
      </div>
    </section>
  );
}

function DeckCard({
  id,
  item,
  viewer,
  onOpenItem,
  onOpenSelf,
}: {
  id: string;
  item: Item | undefined;
  viewer: GameView["viewer"];
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const isSelf = id === SELF_CARD_ID;

  return (
    <div
      ref={setNodeRef}
      className={`deck-card${isDragging ? " deck-card--dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        type="button"
        className="deck-card__grip"
        aria-label={`拖动 ${isSelf ? "我" : (item?.name ?? "")}`}
        {...attributes}
        {...listeners}
      >
        ⠿
      </button>
      {isSelf ? (
        <SelfCard name={viewer.name} actorId={viewer.actorId} compact onOpen={onOpenSelf} />
      ) : item === undefined ? null : (
        <ItemCard item={item} compact onOpen={() => onOpenItem(item.name)} />
      )}
    </div>
  );
}

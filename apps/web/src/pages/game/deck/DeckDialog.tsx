import {
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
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
import { useRef, useState } from "react";
import Dialog from "../sheets/Dialog";
import { CardFace } from "./CardFace";
import { type Card, cardLabel } from "./card";
import {
  DECK_ROW_DROP_PREFIX,
  DECK_ROW_MARKS,
  type DeckRows,
  DRAG_PLACEHOLDER_ID,
  insertionIndex,
  moveCard,
  resolveDrop,
  sameRows,
} from "./deck";

type CardMap = ReadonlyMap<string, Card>;

/**
 * 指针落在卡片上时按卡片排序；落在行头或空行里时按整行接收。
 * 只靠 `closestCenter` 会在行头和卡片之间摇摆，空行的落点会丢。
 */
const deckCollisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const cards = within.filter(
    (collision) => !String(collision.id).startsWith(DECK_ROW_DROP_PREFIX),
  );
  if (cards.length > 0) {
    return cards;
  }
  return within.length > 0 ? within : closestCenter(args);
};

/**
 * 牌库：三个自由容器，卡片可以跨行拖动。
 *
 * 牌里是手牌的全部牌：道具、动作与状态效果；主角是舞台画布上的一张卡，不跟着牌一起整理。
 *
 * 拖动时并不在原顺序上做交换动画，而是先把被拖的卡从行里拿出来，换成一张
 * 虚化占位，然后把占位**实时**移到当前落点：底下的牌已经是最终顺序。
 * 浮层跟着指针走；松手只是把占位换成实卡，所以没有交换/回弹动画。
 * 占位是 `DRAG_PLACEHOLDER_ID`，只存在于这一层预览里；取消就丢弃预览。
 */
export default function DeckDialog({
  cards,
  rows,
  activeRow,
  onSelectRow,
  onReplace,
  onOpenCard,
  onClose,
}: {
  /** 牌按 id 索引：行里只有 id，画的时候按它取回整张牌。 */
  cards: CardMap;
  rows: DeckRows;
  activeRow: number;
  onSelectRow: (row: number) => void;
  onReplace: (rows: DeckRows) => void;
  onOpenCard: (card: Card) => void;
  onClose: () => void;
}) {
  const [activeName, setActiveName] = useState<string | null>(null);
  /** 拖动过程中的预览牌库：被拖的卡换成占位，顺序实时更新。 */
  const [previewRows, setPreviewRows] = useState<DeckRows | null>(null);
  /** 浮层与源卡同尺寸；按下时量一次，避免牌库行高变化后浮层还是旧大小。 */
  const [activeSize, setActiveSize] = useState<{ width: number; height: number } | null>(null);
  /** 被拖卡按下时的位置与宽度：加 delta 得到卡片中心，插入点按中心算。 */
  const activeRect = useRef<{ left: number; width: number } | null>(null);
  /** 同步记下被拖卡 id：第一帧预览还没渲染时，要靠它把源卡从中心比较里剔掉。 */
  const activeId = useRef<string | null>(null);
  const activeCard = activeName === null ? undefined : cards.get(activeName);
  const displayRows = previewRows ?? rows;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragStart(event: DragStartEvent) {
    const active = String(event.active.id);
    activeId.current = active;
    // 源卡还在 DOM 里，直接量它；`active.rect` 在部分传感器下要到拖动开始后才填。
    const source = [...document.querySelectorAll<HTMLElement>("[data-deck-card]")].find(
      (element) => element.dataset.deckCard === active,
    );
    const rect = source?.getBoundingClientRect() ?? event.active.rect.current.initial;
    activeRect.current = rect === null ? null : { left: rect.left, width: rect.width };
    setActiveSize(rect === null ? null : { width: rect.width, height: rect.height });
    setActiveName(active);
    const fromRow = rows.findIndex((ids) => ids.includes(active));
    if (fromRow === -1) {
      return;
    }
    const fromIndex = rows[fromRow]?.indexOf(active) ?? 0;
    // 手一按下，原位置就变成虚化占位；之后的移动只挪这个占位。
    const preview = rows.map((ids) => [...ids]);
    preview[fromRow]?.splice(fromIndex, 1, DRAG_PLACEHOLDER_ID);
    setPreviewRows(preview);
  }

  /**
   * 拖动中实时更新预览。`onDragMove` 每动一下都会来，`onDragOver` 只在 over 变时来；
   * 两个都接，保证占位跟着卡片中心连续走，而不是等到跨过整张卡才跳一下。
   */
  function updatePreview(over: DragOverEvent["over"], delta: DragOverEvent["delta"]) {
    if (over === null) {
      return;
    }
    const overId = String(over.id);
    if (overId === DRAG_PLACEHOLDER_ID) {
      return;
    }
    setPreviewRows((previous) => {
      if (previous === null) {
        return previous;
      }
      const target = resolveDrop(previous, overId);
      if (target === null) {
        return previous;
      }
      // 用**被拖卡的中心**和行内实卡的中心排插入位；占位自己不算，
      // 否则它每挪一格都会改变被比较的中心，越拖越跳。
      const ghostIndex = previous[target.row]?.indexOf(DRAG_PLACEHOLDER_ID) ?? -1;
      let index = target.index;
      const start = activeRect.current;
      if (start !== null) {
        const rowElement = document.querySelector(`.deck-row[data-deck-row="${target.row}"]`);
        if (rowElement !== null) {
          const cards = [...rowElement.querySelectorAll<HTMLElement>(".deck-card")].filter(
            // 第一帧预览还没换掉源卡：它自己不能参与中心比较，否则索引会多一位。
            (card) => card.dataset.deckCard !== activeId.current,
          );
          const centers = cards.map((card) => {
            const rect = card.getBoundingClientRect();
            return rect.left + rect.width / 2;
          });
          const centerX = start.left + delta.x + start.width / 2;
          index = insertionIndex(centers, centerX, ghostIndex === -1 ? undefined : ghostIndex);
        }
      }
      // `insertionIndex` 给的是「拿掉占位之后」的下标；`moveCard` 要的是移动前的下标，
      // 占位在目标前面时补一位，否则同一行往右永远挪不动。
      const toIndex = ghostIndex !== -1 && ghostIndex < index ? index + 1 : index;
      const next = moveCard(previous, DRAG_PLACEHOLDER_ID, target.row, toIndex);
      return sameRows(previous, next) ? previous : next;
    });
  }

  function handleDragOver(event: DragOverEvent) {
    updatePreview(event.over, event.delta);
  }

  function handleDragMove(event: DragMoveEvent) {
    updatePreview(event.over, event.delta);
  }

  function handleDragEnd() {
    const preview = previewRows;
    const active = activeName;
    setActiveName(null);
    setPreviewRows(null);
    setActiveSize(null);
    activeRect.current = null;
    activeId.current = null;
    if (preview === null || active === null) {
      return;
    }
    const row = preview.findIndex((names) => names.includes(DRAG_PLACEHOLDER_ID));
    const target = preview[row];
    if (row === -1 || target === undefined) {
      return;
    }
    const index = target.indexOf(DRAG_PLACEHOLDER_ID);
    // 占位已经在最终位置：直接把占位换成实卡，整副牌一次性落到正式状态。
    const next = preview.map((names) => [...names]);
    const nextTarget = next[row];
    if (nextTarget !== undefined) {
      nextTarget[index] = active;
    }
    onReplace(next);
    onSelectRow(row);
  }

  function handleDragCancel() {
    // 取消：预览整个丢掉，正式牌库从来没动过。
    setActiveName(null);
    setPreviewRows(null);
    setActiveSize(null);
    activeRect.current = null;
    activeId.current = null;
  }

  return (
    <Dialog title="牌库" variant="deck" onClose={onClose}>
      <div className="deck">
        <DndContext
          sensors={sensors}
          collisionDetection={deckCollisionDetection}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragMove={handleDragMove}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="deck__rows">
            {displayRows.map((ids, index) => (
              <DeckRow
                key={DECK_ROW_MARKS[index] ?? index}
                index={index}
                ids={ids}
                cards={cards}
                active={index === activeRow}
                ghostCard={activeCard}
                onSelect={() => onSelectRow(index)}
                onOpenCard={onOpenCard}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeCard === undefined ? null : (
              <div
                className={`drag-overlay card card--${activeCard.type}`}
                style={activeSize ?? undefined}
              >
                <CardFace card={activeCard} />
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
  ids,
  cards,
  active,
  ghostCard,
  onSelect,
  onOpenCard,
}: {
  index: number;
  ids: readonly string[];
  cards: CardMap;
  active: boolean;
  ghostCard: Card | undefined;
  onSelect: () => void;
  onOpenCard: (card: Card) => void;
}) {
  const { setNodeRef } = useDroppable({ id: `${DECK_ROW_DROP_PREFIX}${index}` });
  const mark = DECK_ROW_MARKS[index] ?? String(index + 1);
  // 高亮跟着占位所在的当前目标行走：指针压在实卡上时 `over` 是卡片而不是整行，
  // 只看 `useDroppable` 的 `isOver` 会让行背景在卡片之间忽亮忽灭。
  const hot = ids.includes(DRAG_PLACEHOLDER_ID);

  return (
    <section
      ref={setNodeRef}
      data-deck-row={index}
      className={`deck-row${active ? " deck-row--active" : ""}${hot ? " deck-row--over" : ""}`}
    >
      <button type="button" className="deck-row__head" onClick={onSelect}>
        <span className="deck-row__mark">{mark}</span>
        <span className="deck-row__count">{ids.length}</span>
      </button>
      <div className="deck-row__cards">
        <SortableContext items={[...ids]} strategy={horizontalListSortingStrategy}>
          {ids.map((id) =>
            id === DRAG_PLACEHOLDER_ID ? (
              <GhostCard key={id} card={ghostCard} />
            ) : (
              <DeckCard key={id} id={id} card={cards.get(id)} onOpenCard={onOpenCard} />
            ),
          )}
        </SortableContext>
      </div>
    </section>
  );
}

/** 被拖卡片的占位：长着同一张脸，但虚化、虚线、不能点；同时作为落点，避免指针停在占位上时来回跳。 */
function GhostCard({ card }: { card: Card | undefined }) {
  const { setNodeRef } = useDroppable({ id: DRAG_PLACEHOLDER_ID });
  return (
    <div
      ref={setNodeRef}
      className={`deck-ghost card card--${card?.type ?? "item"}`}
      aria-hidden="true"
    >
      {card === undefined ? null : <CardFace card={card} />}
    </div>
  );
}

function DeckCard({
  id,
  card,
  onOpenCard,
}: {
  id: string;
  card: Card | undefined;
  onOpenCard: (card: Card) => void;
}) {
  const { attributes, listeners, setNodeRef } = useSortable({ id });

  return (
    <button
      type="button"
      ref={setNodeRef}
      className={`deck-card card card--${card?.type ?? "item"}`}
      aria-label={card === undefined ? undefined : cardLabel(card)}
      data-deck-card={id}
      {...attributes}
      {...listeners}
      onClick={card === undefined ? undefined : () => onOpenCard(card)}
    >
      {card === undefined ? null : <CardFace card={card} />}
    </button>
  );
}

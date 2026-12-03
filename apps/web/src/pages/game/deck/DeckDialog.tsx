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
import type { GameView } from "../../../features/games/useGameView";
import Dialog from "../Dialog";
import {
  DECK_ROW_DROP_PREFIX,
  DECK_ROW_MARKS,
  type DeckRows,
  insertionIndex,
  moveCard,
  resolveDrop,
  SELF_CARD_ID,
  sameRows,
} from "./deck";
import { ItemCardFace } from "./ItemCard";
import { SelfCardFace } from "./SelfCard";

type Item = GameView["viewer"]["items"][number];
type ItemMap = Map<string, Item>;

/** 拖动时行里的临时占位 id；只活在预览里，不落到 `useDeck` 的正式牌库。 */
const PLACEHOLDER_ID = "__drag_placeholder__";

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
 * 我的牌：四个自由容器，卡片可以跨行拖动；「我」也是其中一张卡。
 *
 * 拖动时并不在原顺序上做交换动画，而是先把被拖的卡从行里拿出来，换成一张
 * 虚化占位，然后把占位**实时**移到当前落点：底下的牌已经是最终顺序。
 * 浮层跟着指针走；松手只是把占位换成实卡，所以没有交换/回弹动画。
 * 占位是 `PLACEHOLDER_ID`，只存在于这一层预览里；取消就丢弃预览。
 */
export default function DeckDialog({
  view,
  rows,
  activeRow,
  onSelectRow,
  onReplace,
  onOpenItem,
  onOpenSelf,
  onClose,
}: {
  view: GameView;
  rows: DeckRows;
  activeRow: number;
  onSelectRow: (row: number) => void;
  onReplace: (rows: DeckRows) => void;
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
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
  const items: ItemMap = new Map(view.viewer.items.map((item) => [item.name, item]));
  const activeItem = activeName === null ? undefined : items.get(activeName);
  const wearCount = view.viewer.items.filter((item) => item.wornSlot !== undefined).length;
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
    const fromRow = rows.findIndex((names) => names.includes(active));
    if (fromRow === -1) {
      return;
    }
    const fromIndex = rows[fromRow]?.indexOf(active) ?? 0;
    // 手一按下，原位置就变成虚化占位；之后的移动只挪这个占位。
    const preview = rows.map((names) => [...names]);
    preview[fromRow]?.splice(fromIndex, 1, PLACEHOLDER_ID);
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
    if (overId === PLACEHOLDER_ID) {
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
      const ghostIndex = previous[target.row]?.indexOf(PLACEHOLDER_ID) ?? -1;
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
      const next = moveCard(previous, PLACEHOLDER_ID, target.row, toIndex);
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
    const row = preview.findIndex((names) => names.includes(PLACEHOLDER_ID));
    const target = preview[row];
    if (row === -1 || target === undefined) {
      return;
    }
    const index = target.indexOf(PLACEHOLDER_ID);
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
    <Dialog title="我的牌" variant="deck" onClose={onClose}>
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
            {displayRows.map((names, index) => (
              <DeckRow
                key={DECK_ROW_MARKS[index] ?? index}
                index={index}
                names={names}
                items={items}
                viewer={view.viewer}
                active={index === activeRow}
                wearCount={wearCount}
                ghostItem={activeItem}
                ghostSelf={activeName === SELF_CARD_ID}
                onSelect={() => onSelectRow(index)}
                onOpenItem={onOpenItem}
                onOpenSelf={onOpenSelf}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeName === null ? null : activeName === SELF_CARD_ID ? (
              <div
                className="deck-overlay card card--self card--deck"
                style={activeSize ?? undefined}
              >
                <SelfCardFace name={view.viewer.name} wearCount={wearCount} />
              </div>
            ) : activeItem === undefined ? null : (
              <div
                className="deck-overlay card card--item card--deck"
                style={activeSize ?? undefined}
              >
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
  wearCount,
  ghostItem,
  ghostSelf,
  onSelect,
  onOpenItem,
  onOpenSelf,
}: {
  index: number;
  names: readonly string[];
  items: ItemMap;
  viewer: GameView["viewer"];
  active: boolean;
  wearCount: number;
  ghostItem: Item | undefined;
  ghostSelf: boolean;
  onSelect: () => void;
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${DECK_ROW_DROP_PREFIX}${index}` });
  const mark = DECK_ROW_MARKS[index] ?? String(index + 1);

  return (
    <section
      ref={setNodeRef}
      data-deck-row={index}
      className={`deck-row${active ? " deck-row--active" : ""}${isOver ? " deck-row--over" : ""}`}
    >
      <button type="button" className="deck-row__head" onClick={onSelect}>
        <span className="deck-row__mark">{mark}</span>
        <span className="deck-row__count">{names.length}</span>
      </button>
      <div className="deck-row__cards">
        <SortableContext items={[...names]} strategy={horizontalListSortingStrategy}>
          {names.map((id) =>
            id === PLACEHOLDER_ID ? (
              <GhostCard
                key={id}
                item={ghostItem}
                viewer={viewer}
                wearCount={wearCount}
                isSelf={ghostSelf}
              />
            ) : (
              <DeckCard
                key={id}
                id={id}
                item={items.get(id)}
                viewer={viewer}
                wearCount={wearCount}
                onOpenItem={onOpenItem}
                onOpenSelf={onOpenSelf}
              />
            ),
          )}
        </SortableContext>
        {names.length === 0 ? <p className="deck-row__empty">拖动卡片到这里</p> : null}
      </div>
    </section>
  );
}

/** 被拖卡片的占位：长着同一张脸，但虚化、虚线、不能点；同时作为落点，避免指针停在占位上时来回跳。 */
function GhostCard({
  item,
  viewer,
  wearCount,
  isSelf,
}: {
  item: Item | undefined;
  viewer: GameView["viewer"];
  wearCount: number;
  isSelf: boolean;
}) {
  const { setNodeRef } = useDroppable({ id: PLACEHOLDER_ID });
  return (
    <div
      ref={setNodeRef}
      className={`deck-ghost card ${isSelf ? "card--self" : "card--item"} card--deck`}
      aria-hidden="true"
    >
      {isSelf ? (
        <SelfCardFace name={viewer.name} wearCount={wearCount} />
      ) : item === undefined ? null : (
        <ItemCardFace item={item} />
      )}
    </div>
  );
}

function DeckCard({
  id,
  item,
  viewer,
  wearCount,
  onOpenItem,
  onOpenSelf,
}: {
  id: string;
  item: Item | undefined;
  viewer: GameView["viewer"];
  wearCount: number;
  onOpenItem: (name: string) => void;
  onOpenSelf: () => void;
}) {
  const { attributes, listeners, setNodeRef } = useSortable({ id });
  const isSelf = id === SELF_CARD_ID;

  return (
    <button
      type="button"
      ref={setNodeRef}
      className={`deck-card card ${isSelf ? "card--self" : "card--item"} card--deck`}
      aria-label={
        isSelf
          ? `主角 ${viewer.name}`
          : item === undefined
            ? undefined
            : `${item.kindLabel} ${item.name}`
      }
      data-deck-card={id}
      {...attributes}
      {...listeners}
      onClick={isSelf ? onOpenSelf : item === undefined ? undefined : () => onOpenItem(item.name)}
    >
      {isSelf ? (
        <SelfCardFace name={viewer.name} wearCount={wearCount} />
      ) : item === undefined ? null : (
        <ItemCardFace item={item} />
      )}
    </button>
  );
}

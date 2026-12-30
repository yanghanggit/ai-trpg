import type { DragEndEvent, DragMoveEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { type DialogueKind, isDialogueKind } from "../../../features/turns/turnDraft";
import { centerOf, dropCenterOf } from "../stage/dragPoint";
import {
  ACTOR_PORTRAIT_DROP_ID,
  type DialogueTarget,
  dropIntent,
  type EquipSlotDropData,
  isEquipSlotDrop,
  type StageItemTarget,
} from "../stage/dropIntent";
import type { StagePoint } from "../stage/stageView";
import type { Card } from "./card";
import {
  type DeckRows,
  DRAG_PLACEHOLDER_ID,
  HAND_ROW_DROP_ID,
  HAND_ROW_DROP_PREFIX,
  insertionIndex,
  moveCard,
  sameRows,
} from "./deck";

type Item = GameView["viewer"]["items"][number];

/** 手牌的行序读写（来自 `useDeck`）。 */
export type HandDeck = {
  rows: DeckRows;
  activeRow: number;
  setActiveRow: (row: number) => void;
  replace: (next: DeckRows) => void;
};

/**
 * 手牌的拖拽：拖动中的预览、松手后的落点。
 *
 * 正式牌库只在松手时动一次；拖动期间改的是 `handPreview`。
 * 落在自己身上（画布上的卡 / 详情里的立绘）交给 `onEquip`，落在容器里的道具上写一条 pickup，
 * 宣告牌落在画布上是放下那一句，说话与耳语落在那个人身上，其余要么放弃、要么重排。
 */
export function useHandDrag({
  deck,
  blocked,
  pinned,
  pickup,
  announce,
  emanate,
  dialogue,
  onEquip,
}: {
  deck: HandDeck;
  /** 换装被门禁挡住：落到身上也不穿。 */
  blocked: boolean;
  /** 只能待在第一行的牌（动作牌与状态效果牌）：拖到别的行落不下来。 */
  pinned: ReadonlySet<string>;
  /** 落进容器里的道具就是写一条 pickup；`blocked` 时不写。 */
  pickup: { blocked: boolean; onPlan: (target: StageItemTarget) => void };
  /** 宣告牌落到画布上就是放下那一句：牌落在松手处，写草稿、开面板。 */
  announce: { blocked: boolean; onPlace: (point: StagePoint) => void };
  /** 发出牌与宣告同形。 */
  emanate: { blocked: boolean; onPlace: (point: StagePoint) => void };
  /** 说话与耳语落在在场卡上：草稿记一条，写什么在面板里。 */
  dialogue: { blocked: boolean; onPlan: (kind: DialogueKind, signatureSeq: number) => void };
  onEquip: (item: Item) => void;
}) {
  const [dragCard, setDragCard] = useState<Card | null>(null);
  const [handPreview, setHandPreview] = useState<DeckRows | null>(null);
  const dragRect = useRef<{ left: number; width: number } | null>(null);
  /** 按下那一刻这张牌的中心：松手落位从它加上位移算（拖动中源卡会被占位替下）。 */
  const dragCenter = useRef<StagePoint | null>(null);
  const dragId = useRef<string | null>(null);
  const dragFromRow = useRef<number | null>(null);

  /** 丢掉这一次拖动的全部临时状态；正式牌库不动。 */
  function reset() {
    setDragCard(null);
    setHandPreview(null);
    dragRect.current = null;
    dragCenter.current = null;
    dragId.current = null;
    dragFromRow.current = null;
  }

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as { card?: Card } | undefined;
    const card = data?.card;
    if (card === undefined) {
      // 身上的一件由 `useWornDrag` 接：这一套只认带 `card` 的手牌。
      return;
    }
    const fromRow = deck.rows.findIndex((row) => row.includes(card.id));
    if (fromRow === -1) {
      return;
    }
    dragId.current = card.id;
    dragFromRow.current = fromRow;
    // 源卡还在 DOM 里，直接量它；`active.rect` 在部分传感器下要到拖动开始后才填。
    const source = [...document.querySelectorAll<HTMLElement>("[data-hand-card]")].find(
      (element) => element.dataset.handCard === card.id,
    );
    const rect = source?.getBoundingClientRect() ?? event.active.rect.current.initial;
    // 源卡可能正被悬浮放大：占位要布局尺寸，否则比别的卡大一圈。
    const layoutWidth = source?.offsetWidth ?? rect?.width ?? 0;
    dragRect.current =
      rect === null
        ? null
        : { left: rect.left + (rect.width - layoutWidth) / 2, width: layoutWidth };
    dragCenter.current = centerOf(source ?? null);
    setDragCard(card);
    const fromIndex = deck.rows[fromRow]?.indexOf(card.id) ?? 0;
    // 手一按下，原位置就变成虚化占位；之后的移动只挪这个占位。
    const preview = deck.rows.map((row) => [...row]);
    preview[fromRow]?.splice(fromIndex, 1, DRAG_PLACEHOLDER_ID);
    setHandPreview(preview);
  }

  /** 拖动中：行内按被拖卡中心落位；拖到行键上手牌立刻切到那一行，占位追加到行末。 */
  function updatePreview(over: DragOverEvent["over"], delta: DragOverEvent["delta"]) {
    // 拖的不是手牌（比如身上的一件）：这一套什么都不管，连当前行也不切。
    if (dragId.current === null || over === null) {
      return;
    }
    // 钉在首行的牌只能待在第一行：拖到二、三行上连预览都不跟过去。
    const pinnedCard = pinned.has(dragId.current);
    const overId = String(over.id);
    if (
      overId === DRAG_PLACEHOLDER_ID ||
      overId === ACTOR_PORTRAIT_DROP_ID ||
      isEquipSlotDrop(overId)
    ) {
      return;
    }
    let targetRow: number;
    let append: boolean;
    if (overId === HAND_ROW_DROP_ID) {
      targetRow = deck.activeRow;
      append = false;
    } else if (overId.startsWith(HAND_ROW_DROP_PREFIX)) {
      const row = Number(overId.slice(HAND_ROW_DROP_PREFIX.length));
      if (!Number.isInteger(row) || row < 0 || row >= deck.rows.length) {
        return;
      }
      targetRow = row;
      append = true;
    } else {
      return;
    }
    if (pinnedCard && targetRow !== 0) {
      return;
    }
    if (targetRow !== deck.activeRow) {
      deck.setActiveRow(targetRow);
    }
    setHandPreview((previous) => {
      if (previous === null) {
        return previous;
      }
      const ghostIndex = previous[targetRow]?.indexOf(DRAG_PLACEHOLDER_ID) ?? -1;
      let index = previous[targetRow]?.length ?? 0;
      const start = dragRect.current;
      if (!append && start !== null) {
        const rowElement = document.querySelector(".board__row");
        if (rowElement !== null) {
          // 占位自己没有 data 属性；源卡在预览第一帧还可能在，按 id 剔掉。
          const cards = [...rowElement.querySelectorAll<HTMLElement>("[data-hand-card]")].filter(
            (card) => card.dataset.handCard !== dragId.current,
          );
          const centers = cards.map((card) => {
            const rect = card.getBoundingClientRect();
            return rect.left + rect.width / 2;
          });
          const centerX = start.left + delta.x + start.width / 2;
          index = insertionIndex(centers, centerX, ghostIndex === -1 ? undefined : ghostIndex);
        }
      }
      // `insertionIndex` 给的是「拿掉占位之后」的下标；`moveCard` 要的是移动前的下标。
      const toIndex = ghostIndex !== -1 && ghostIndex < index ? index + 1 : index;
      const next = moveCard(previous, DRAG_PLACEHOLDER_ID, targetRow, toIndex);
      return sameRows(previous, next) ? previous : next;
    });
  }

  function onDragOver(event: DragOverEvent) {
    updatePreview(event.over, event.delta);
  }

  function onDragMove(event: DragMoveEvent) {
    updatePreview(event.over, event.delta);
  }

  function onDragEnd(event: DragEndEvent) {
    const card = dragCard;
    const preview = handPreview;
    const fromRow = dragFromRow.current;
    const center = dragCenter.current;
    reset();
    if (card === null) {
      return;
    }
    const overId = event.over === null ? null : String(event.over.id);
    const overData = event.over?.data.current as
      | ({ pickup?: StageItemTarget; dialogue?: DialogueTarget } & Partial<EquipSlotDropData>)
      | undefined;
    const overStageItem = overData?.pickup;
    const overDialogue = overData?.dialogue;
    const overEquipSlot = overData?.equipSlot;
    // 穿上、写 pickup、放下与放弃都不是重排：先把行复位，再按意图走。
    const intent = dropIntent({
      overId,
      overStageItem: overStageItem ?? null,
      card,
      blocked,
      planBlocked: pickup.blocked,
      announceBlocked: announce.blocked,
      emanateBlocked: emanate.blocked,
      overDialogue: overDialogue ?? null,
      overEquipSlot: overEquipSlot ?? null,
      dialogueBlocked: dialogue.blocked,
    });
    if (intent !== "hand") {
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      // `dropIntent` 只在能穿的牌上给 `equip`，这里只是把那一件交给页面去落账。
      if (intent === "equip" && card.type === "item") {
        onEquip(card.item);
      }
      if (intent === "plan-pickup" && overStageItem !== undefined) {
        pickup.onPlan(overStageItem);
      }
      if (intent === "plan-dialogue" && overDialogue !== undefined) {
        if (card.type === "action" && isDialogueKind(card.action.kind)) {
          dialogue.onPlan(card.action.kind, overDialogue.signatureSeq);
        }
      }
      if (intent === "plan-announce") {
        const point = dropCenterOf(center, event);
        if (point !== null) {
          announce.onPlace(point);
        }
      }
      if (intent === "plan-emanate") {
        const point = dropCenterOf(center, event);
        if (point !== null) {
          emanate.onPlace(point);
        }
      }
      return;
    }
    if (preview === null) {
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      return;
    }
    const row = preview.findIndex((ids) => ids.includes(DRAG_PLACEHOLDER_ID));
    const at = row === -1 ? -1 : (preview[row]?.indexOf(DRAG_PLACEHOLDER_ID) ?? -1);
    if (row === -1 || at === -1) {
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      return;
    }
    const next = preview.map((ids) => [...ids]);
    next[row]?.splice(at, 1, card.id);
    // 占位已经在最终位置：一次提交，手牌跟着落到那一行。
    deck.replace(next);
    deck.setActiveRow(row);
  }

  function onDragCancel() {
    const fromRow = dragFromRow.current;
    reset();
    if (fromRow !== null) {
      deck.setActiveRow(fromRow);
    }
  }

  return {
    dragCard,
    handPreview,
    onDragStart,
    onDragOver,
    onDragMove,
    onDragEnd,
    onDragCancel,
  };
}

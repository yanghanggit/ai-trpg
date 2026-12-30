import {
  type Collision,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type ReactNode, useMemo, useRef, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { type DialogueKind, isDialogueKind } from "../../../features/turns/turnDraft";
import { CardFace } from "../deck/CardFace";
import { type Card, wearableSlotOf } from "../deck/card";
import type { DeckRows } from "../deck/deck";
import { useAnnounceDrag } from "../deck/useAnnounceDrag";
import { useCoverDrag } from "../deck/useCoverDrag";
import { type DialogueFace, useDialogueDrag } from "../deck/useDialogueDrag";
import { useEmanateDrag } from "../deck/useEmanateDrag";
import { type HandDeck, useHandDrag } from "../deck/useHandDrag";
import { useWornDrag } from "../deck/useWornDrag";
import { WornCardFace } from "../deck/WornCard";
import { AnnounceFace } from "./AnnounceCard";
import { cardNodeOf, grabOffsetOf } from "./dragPoint";
import {
  ACTOR_TARGET_PREFIX,
  type DialogueDrag,
  type DropFrame,
  framesUnder,
  isEquipSlotDrop,
  isGeneralDrop,
  isHandRow,
  SELF_CARD_DROP_ID,
  STAGE_SURFACE_DROP_ID,
  type StageItemTarget,
  selfCardUnder,
} from "./dropIntent";
import { EmanateFace } from "./EmanateCard";
import type { StagePoint } from "./stageView";

type Item = GameView["viewer"]["items"][number];

/**
 * 能被抓起来的东西：按下那一刻按它量牌心，也按它量浮层该多大。
 *
 * 身上的那件与屉里那张盖牌也算在内——它们同样是牌，只是各带一个自己的标记。
 */
const GRABBED =
  "[data-hand-card], [data-worn-card], [data-cover-card], [data-announce-card], [data-emanate-card], [data-dialogue-pile], [data-dialogue-card]";

/** 转过角度的源卡，dnd-kit 量到的是旋转后的外接框（它只反解 translate 与 scale）：
 *  浮层要补回外接框多出来的那一半，牌心才对得上指针。 */
function tiltOffsetOf(element: HTMLElement): { x: number; y: number } {
  const none = { x: 0, y: 0 };
  const { transform } = getComputedStyle(element);
  if (transform === "none") {
    return none;
  }
  const matrix = new DOMMatrixReadOnly(transform);
  if (matrix.b === 0 && matrix.c === 0) {
    return none;
  }
  const rect = element.getBoundingClientRect();
  return {
    x: (rect.width - element.offsetWidth) / 2,
    y: (rect.height - element.offsetHeight) / 2,
  };
}

/** 落到人身上时，牌心可以离那张卡多远仍算「压到了」：压到边再让一点。 */
const SNAP_PAD = 24;

/** 这一下拖的是什么：前两种按「牌心」换一套落点，其余走老路。 */
type Carrying = "dialogue" | "announce" | "emanate" | "other";

function carryingOf(
  data: { card?: Card; announce?: boolean; emanate?: boolean; dialogue?: unknown } | undefined,
): Carrying {
  const card = data?.card;
  if (
    data?.dialogue !== undefined ||
    (card?.type === "action" && isDialogueKind(card.action.kind))
  ) {
    return "dialogue";
  }
  if (data?.announce === true || (card?.type === "action" && card.action.kind === "announce")) {
    return "announce";
  }
  if (data?.emanate === true || (card?.type === "action" && card.action.kind === "emanate")) {
    return "emanate";
  }
  return "other";
}

/** 五条拖动合成一份事件表：`DndContext` 只接一次，各自不认识的提前退出。 */
export type SeatDragHandlers = {
  onDragStart: (event: DragStartEvent) => void;
  onDragOver: (event: DragOverEvent) => void;
  onDragMove: (event: DragMoveEvent) => void;
  onDragEnd: (event: DragEndEvent) => void;
  onDragCancel: () => void;
};

export type SeatDrag = {
  sensors: ReturnType<typeof useSensors>;
  collisionDetection: CollisionDetection;
  handlers: SeatDragHandlers;
  /** 此刻拖着的那张手牌 / 那一件 / 那张盖牌 / 桌上那张宣告 / 那一摞对话。 */
  dragCard: Card | null;
  wornCard: Item | null;
  coverCard: Card | null;
  announceMessage: string | null;
  emanateMessage: string | null;
  dialogueCard: DialogueFace | null;
  handPreview: DeckRows | null;
  /** 抓起来那一张的布局尺寸：浮层与行里的占位都画这么大。 */
  dragSize: { width: number; height: number } | null;
  /** 这张手牌此刻能不能落到自己身上。 */
  dropReady: boolean;
  /** 跟着指针走的那张脸，交给 `DragOverlay`。 */
  preview: () => ReactNode;
};

/**
 * 牌桌上的五条拖动：手牌、身上的一件、舞台道具上的盖牌、桌上那张宣告、对话草稿。
 *
 * 落点优先级：装备槽 → 自己那张卡 → 行键 / 手牌行 → 画布底面。那张卡按真实矩形命中；
 * 画布底面排最后，别处命中时它什么都不算。
 */
export function useSeatDrag({
  deck,
  blocked,
  pinned,
  pickup,
  announce,
  emanate,
  dialogue,
  onCover,
  onEquip,
  onUnequip,
}: {
  deck: HandDeck;
  /** 换装被门禁挡住：落到身上也不穿，身上的那件也拖不动。 */
  blocked: boolean;
  /** 只能待在第一行的牌（动作牌）。 */
  pinned: ReadonlySet<string>;
  /** 落到容器里的道具上就是写一条 pickup。 */
  pickup: { blocked: boolean; onPlan: (target: StageItemTarget) => void };
  /**
   * 宣告牌的两条路：手牌里那张落到画布上是放下（`onPlace`），
   * 桌上那张拖回手牌是撤回（`onWithdraw`）、落在画布别处是换位置（`onMove`）。
   */
  announce: {
    blocked: boolean;
    placed: boolean;
    /** 草稿里那一句：桌上那张与浮层画同一份。 */
    message: string;
    onPlace: (point: StagePoint) => void;
    onMove: (point: StagePoint) => void;
    onWithdraw: () => void;
  };
  /** 发出牌的两条路：与宣告同形。 */
  emanate: {
    blocked: boolean;
    placed: boolean;
    message: string;
    onPlace: (point: StagePoint) => void;
    onMove: (point: StagePoint) => void;
    onWithdraw: () => void;
  };
  /** 说话与耳语：手牌上那张落到人身上写一条；草稿拖起来换目标 / 撤回。 */
  dialogue: {
    blocked: boolean;
    onPlan: (kind: DialogueKind, signatureSeq: number) => void;
    onRetarget: (drag: DialogueDrag, to: number) => void;
    onWithdraw: (drag: DialogueDrag) => void;
  };
  /** 盖牌拖下来：落在别的道具上改拾，落在别处撤回。 */
  onCover: { onUnplan: () => void; onReplan: (target: StageItemTarget) => void };
  onEquip: (item: Item) => void;
  onUnequip: (item: Item) => void;
}): SeatDrag {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  /** 按下那一刻牌心与指针的差：整场拖动都加它，落点一律按牌心算。 */
  const grab = useRef<StagePoint | null>(null);
  /** 碰撞回调里拿不到 `active.data`（只有 `onDragStart` 那一份有），种类在这里记一次。 */
  const carrying = useRef<Carrying>("other");

  const collisionDetection = useMemo<CollisionDetection>(() => {
    /** 牌心此刻在屏幕的哪一点；指针不在了（键盘拖动）就是 `null`。 */
    function centerAt(pointer: StagePoint | null): StagePoint | null {
      if (pointer === null) {
        return null;
      }
      const offset = grab.current;
      return offset === null ? pointer : { x: pointer.x + offset.x, y: pointer.y + offset.y };
    }

    /**
     * 牌心压在哪些落点上，按 dnd-kit 认的那种命中交回（`over` 与高亮都从它来）。
     *
     * 框按元素此刻的真实矩形量：dnd-kit 那份反解掉了 transform，`translate(-50%, -50%)`
     * 摆的卡会偏半张卡。
     */
    function hitsAt(
      args: Parameters<CollisionDetection>[0],
      center: StagePoint | null,
      kinds: { actors?: boolean; hand?: boolean; surface?: boolean },
    ): Collision[] {
      if (center === null) {
        return pointerWithin(args);
      }
      const pad = kinds.actors === true ? SNAP_PAD : 0;
      const frames: DropFrame[] = [];
      for (const container of args.droppableContainers) {
        const id = String(container.id);
        const picked =
          (kinds.actors === true && id.startsWith(ACTOR_TARGET_PREFIX)) ||
          (kinds.hand === true && isHandRow(id)) ||
          (kinds.surface === true && id === STAGE_SURFACE_DROP_ID);
        const node = container.node.current;
        if (!picked || node === null) {
          continue;
        }
        const rect = node.getBoundingClientRect();
        frames.push({
          id,
          rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
        });
      }
      return framesUnder(frames, center, pad).flatMap((frame) => {
        const container = args.droppableContainers.find((entry) => String(entry.id) === frame.id);
        return container === undefined
          ? []
          : [{ id: frame.id, data: { droppableContainer: container, value: 0 } }];
      });
    }

    return (args) => {
      const center = centerAt(args.pointerCoordinates);
      // 对话（手牌里那张 / 桌上那摞 / 面板里的一行）：只认人与手牌行。
      if (carrying.current === "dialogue") {
        return hitsAt(args, center, { actors: true, hand: true });
      }
      // 宣告：桌上那张换位置、手牌里那张放下，都只认画布底面；手牌行里照常排。
      if (carrying.current === "announce") {
        return hitsAt(args, center, { surface: true, hand: true });
      }
      if (carrying.current === "emanate") {
        return hitsAt(args, center, { surface: true, hand: true });
      }
      const hits = pointerWithin(args);
      // 命中装备槽时屏蔽背后的自己卡。
      const slots = hits.filter((hit) => isEquipSlotDrop(String(hit.id)));
      const container =
        slots.length > 0 ? null : selfCardUnder(args.droppableContainers, args.pointerCoordinates);
      const card =
        container === null
          ? undefined
          : { id: SELF_CARD_DROP_ID, data: { droppableContainer: container, value: 0 } };
      const surface = hits.find((hit) => hit.id === STAGE_SURFACE_DROP_ID);
      const rest = hits.filter(
        (hit) => !isEquipSlotDrop(String(hit.id)) && isGeneralDrop(String(hit.id)),
      );
      return [
        ...slots,
        ...(card === undefined ? [] : [card]),
        ...rest,
        ...(surface === undefined ? [] : [surface]),
      ];
    };
  }, []);

  const {
    dragCard,
    handPreview,
    onDragStart: onHandDragStart,
    onDragOver,
    onDragMove,
    onDragEnd: onHandDragEnd,
    onDragCancel: onHandDragCancel,
  } = useHandDrag({ deck, blocked, pinned, pickup, announce, emanate, dialogue, onEquip });

  /**
   * 身上那一件的拖动：与手牌共用同一个 `DndContext`，但各记各的状态。
   * 两条路在 `onDragStart` 里按数据分岔，互相提前退出。
   */
  const {
    wornCard,
    onDragStart: onWornDragStart,
    onDragEnd: onWornDragEnd,
    onDragCancel: onWornDragCancel,
  } = useWornDrag({ blocked, onUnequip });

  /** 盖牌：拖下来就是撤回，拖到别的道具上就是改拾。 */
  const {
    coverCard,
    onDragStart: onCoverDragStart,
    onDragEnd: onCoverDragEnd,
    onDragCancel: onCoverDragCancel,
  } = useCoverDrag({ onUnplan: onCover.onUnplan, onReplan: onCover.onReplan });

  /** 桌上的宣告牌：拖回手牌是撤回，落在画布上是换位置。 */
  const {
    announceMessage,
    onDragStart: onAnnounceDragStart,
    onDragEnd: onAnnounceDragEnd,
    onDragCancel: onAnnounceDragCancel,
  } = useAnnounceDrag(announce);

  /** 桌上的发出牌：与宣告同一套。 */
  const {
    emanateMessage,
    onDragStart: onEmanateDragStart,
    onDragEnd: onEmanateDragEnd,
    onDragCancel: onEmanateDragCancel,
  } = useEmanateDrag(emanate);

  /** 对话草稿：整摞与单行两种粒度，落点判定同一条。 */
  const {
    dialogueCard,
    onDragStart: onDialogueDragStart,
    onDragEnd: onDialogueDragEnd,
    onDragCancel: onDialogueDragCancel,
  } = useDialogueDrag(dialogue);

  /**
   * 抓起来那一张的布局尺寸，五条拖动共用。
   *
   * 只量源卡的 `offsetWidth/Height`：浮层与行里的占位都要「和拿起来的同一张一样大」，
   * 悬停放大不算在内。
   */
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  /** 歪着的源卡要补的那一半（见 `tiltOffsetOf`）；正着的是 0。 */
  const [dragShift, setDragShift] = useState<{ x: number; y: number } | null>(null);
  /** 这一把抓的是画布上的牌而不是手牌：浮层因此要小一档。 */
  const onCanvas = dragCard === null;

  /** 此刻拖着的这张手牌能不能落到自己身上：能穿、且没被门禁挡住。 */
  const dropReady = !blocked && wearableSlotOf(dragCard) !== undefined;

  /**
   * 拖起来的那张卡的浮层：跟着指针走，尺寸与字号都取源卡的。
   *
   * 尺寸用抓起来那一刻量的内联宽高；字号靠源卡那一档。浮层始终正着——歪是部署之后的样子。
   */
  function preview(): ReactNode {
    const shift = dragShift ?? { x: 0, y: 0 };
    const style =
      dragSize === null ? undefined : { ...dragSize, marginLeft: shift.x, marginTop: shift.y };
    if (wornCard !== null) {
      return (
        <div className="card card--worn drag-overlay" style={style}>
          <WornCardFace item={wornCard} />
        </div>
      );
    }
    if (announceMessage !== null) {
      return (
        <div className="card card--stage drag-overlay" style={style}>
          <AnnounceFace message={announceMessage} />
        </div>
      );
    }
    if (emanateMessage !== null) {
      return (
        <div className="card card--stage drag-overlay" style={style}>
          <EmanateFace message={emanateMessage} />
        </div>
      );
    }
    if (dialogueCard !== null) {
      return (
        <div className="card card--stage drag-overlay" style={style}>
          <span className="card__kind">{dialogueCard.kind}</span>
          <span className="draft-card__text">{dialogueCard.text}</span>
        </div>
      );
    }
    const card = dragCard ?? coverCard;
    if (card === null) {
      return null;
    }
    // 手牌是最大那一档；盖牌来自画布，跟画布上的牌同一档。
    return (
      <div
        className={`card card--${card.type}${onCanvas ? " card--stage" : ""} drag-overlay`}
        style={style}
      >
        <CardFace card={card} />
      </div>
    );
  }

  return {
    sensors,
    collisionDetection,
    handlers: {
      onDragStart: (event) => {
        const grabbed = cardNodeOf(event.activatorEvent, GRABBED);
        setDragSize(
          grabbed === null ? null : { width: grabbed.offsetWidth, height: grabbed.offsetHeight },
        );
        setDragShift(grabbed === null ? null : tiltOffsetOf(grabbed));
        grab.current = grabOffsetOf(event.activatorEvent, GRABBED);
        carrying.current = carryingOf(event.active.data.current);
        onHandDragStart(event);
        onWornDragStart(event);
        onCoverDragStart(event);
        onAnnounceDragStart(event);
        onEmanateDragStart(event);
        onDialogueDragStart(event);
      },
      onDragOver,
      onDragMove,
      onDragEnd: (event) => {
        setDragSize(null);
        setDragShift(null);
        onHandDragEnd(event);
        onWornDragEnd(event);
        onCoverDragEnd(event);
        onAnnounceDragEnd(event);
        onEmanateDragEnd(event);
        onDialogueDragEnd(event);
      },
      onDragCancel: () => {
        setDragSize(null);
        setDragShift(null);
        onHandDragCancel();
        onWornDragCancel();
        onCoverDragCancel();
        onAnnounceDragCancel();
        onEmanateDragCancel();
        onDialogueDragCancel();
      },
    },
    dragCard,
    wornCard,
    coverCard,
    announceMessage,
    emanateMessage,
    dialogueCard,
    handPreview,
    dragSize,
    dropReady,
    preview,
  };
}

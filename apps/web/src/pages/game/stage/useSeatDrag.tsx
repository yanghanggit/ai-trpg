import {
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
import { type ReactNode, useMemo } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { CardFace } from "../deck/CardFace";
import { type ActionCard, type Card, wearableSlotOf } from "../deck/card";
import { type DeckRows, HAND_ROW_DROP_ID, HAND_ROW_DROP_PREFIX } from "../deck/deck";
import { useAnnounceDrag } from "../deck/useAnnounceDrag";
import { useCoverDrag } from "../deck/useCoverDrag";
import { type HandDeck, useHandDrag } from "../deck/useHandDrag";
import { useWornDrag } from "../deck/useWornDrag";
import { WornCardFace } from "../deck/WornCard";
import {
  type AnchorItemTarget,
  PLAYER_CARD_DROP_ID,
  playerCardUnder,
  STAGE_SURFACE_DROP_ID,
} from "./dropIntent";
import type { StagePoint } from "./stageView";

type Item = GameView["viewer"]["items"][number];

/** 两条拖动合成一份事件表：`DndContext` 只接一次，各自不认识的提前退出。 */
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
  /** 此刻拖着的那张手牌 / 那一件 / 那张盖牌 / 桌上那张宣告。 */
  dragCard: Card | null;
  wornCard: Item | null;
  coverCard: Card | null;
  announceCard: ActionCard | null;
  handPreview: DeckRows | null;
  dragSize: { width: number; height: number } | null;
  /** 这张手牌此刻能不能落到自己身上。 */
  dropReady: boolean;
  /** 跟着指针走的那张脸，交给 `DragOverlay`。 */
  preview: () => ReactNode;
};

/**
 * 牌桌上的四条拖动：手牌、身上的一件、锚点上的盖牌、桌上那张宣告。
 *
 * 落点优先级：玩家那张卡 → 行键 / 手牌行 → 画布底面。那张卡按真实矩形命中
 * （dnd-kit 忽略 transform，会偏半张卡）；画布底面排最后，别处命中时它什么都不算。
 */
export function useSeatDrag({
  deck,
  blocked,
  pinned,
  pickup,
  announce,
  onCover,
  onEquip,
  onUnequip,
}: {
  deck: HandDeck;
  /** 换装被门禁挡住：落到身上也不穿，身上的那件也拖不动。 */
  blocked: boolean;
  /** 只能待在第一行的牌（动作牌）。 */
  pinned: ReadonlySet<string>;
  /** 落到锚点道具上就是写一条 pickup。 */
  pickup: { blocked: boolean; onPlan: (target: AnchorItemTarget) => void };
  /**
   * 宣告牌的两条路：手牌里那张落到画布上是放下（`onPlace`），
   * 桌上那张拖回手牌是撤回（`onWithdraw`）、落在画布别处是换位置（`onMove`）。
   */
  announce: {
    blocked: boolean;
    placed: boolean;
    card: ActionCard | null;
    onPlace: (point: StagePoint) => void;
    onMove: (point: StagePoint) => void;
    onWithdraw: () => void;
  };
  /** 盖牌拖下来：落在别的道具上改拾，落在别处撤回。 */
  onCover: { onUnplan: () => void; onReplan: (target: AnchorItemTarget) => void };
  onEquip: (item: Item) => void;
  onUnequip: (item: Item) => void;
}): SeatDrag {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const collisionDetection = useMemo<CollisionDetection>(
    () => (args) => {
      // 桌上的宣告牌：只认画布底面与手牌行（换位置 / 拖回去撤回），别处都落不下。
      const own = (args.active.data.current as { announce?: boolean } | undefined)?.announce;
      if (own === true) {
        return pointerWithin(args).filter(
          (hit) =>
            hit.id === STAGE_SURFACE_DROP_ID ||
            hit.id === HAND_ROW_DROP_ID ||
            String(hit.id).startsWith(HAND_ROW_DROP_PREFIX),
        );
      }
      // 手牌里那张宣告：只有一个落点——画布底面，压在别的卡上也算落在画布上。
      const active = (args.active.data.current as { card?: Card } | undefined)?.card;
      if (active?.type === "action" && active.action.kind === "announce") {
        return pointerWithin(args).filter((hit) => hit.id === STAGE_SURFACE_DROP_ID);
      }
      const container = playerCardUnder(args.droppableContainers, args.pointerCoordinates);
      const card =
        container === null
          ? undefined
          : { id: PLAYER_CARD_DROP_ID, data: { droppableContainer: container, value: 0 } };
      const hits = pointerWithin(args);
      const surface = hits.find((hit) => hit.id === STAGE_SURFACE_DROP_ID);
      const rest = hits.filter(
        (hit) => hit.id !== PLAYER_CARD_DROP_ID && hit.id !== STAGE_SURFACE_DROP_ID,
      );
      return [
        ...(card === undefined ? [] : [card]),
        ...rest,
        ...(surface === undefined ? [] : [surface]),
      ];
    },
    [],
  );

  const {
    dragCard,
    handPreview,
    dragSize,
    onDragStart: onHandDragStart,
    onDragOver,
    onDragMove,
    onDragEnd: onHandDragEnd,
    onDragCancel: onHandDragCancel,
  } = useHandDrag({ deck, blocked, pinned, pickup, announce, onEquip });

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
    announceCard,
    onDragStart: onAnnounceDragStart,
    onDragEnd: onAnnounceDragEnd,
    onDragCancel: onAnnounceDragCancel,
  } = useAnnounceDrag(announce);

  /** 此刻拖着的这张手牌能不能落到自己身上：能穿、且没被门禁挡住。 */
  const dropReady = !blocked && wearableSlotOf(dragCard) !== undefined;

  /** 拖起来的那张卡的浮层：手牌、身上的一件、盖牌各有各的脸，跟着指针走。 */
  function preview(): ReactNode {
    if (wornCard !== null) {
      return (
        <div className="card card--worn worn-overlay">
          <WornCardFace item={wornCard} />
        </div>
      );
    }
    if (announceCard !== null) {
      return (
        <div
          className={`card card--${announceCard.type} hand-overlay`}
          style={dragSize ?? undefined}
        >
          <CardFace card={announceCard} />
        </div>
      );
    }
    const card = dragCard ?? coverCard;
    if (card === null) {
      return null;
    }
    return (
      <div className={`card card--${card.type} hand-overlay`} style={dragSize ?? undefined}>
        <CardFace card={card} />
      </div>
    );
  }

  return {
    sensors,
    collisionDetection,
    handlers: {
      onDragStart: (event) => {
        onHandDragStart(event);
        onWornDragStart(event);
        onCoverDragStart(event);
        onAnnounceDragStart(event);
      },
      onDragOver,
      onDragMove,
      onDragEnd: (event) => {
        onHandDragEnd(event);
        onWornDragEnd(event);
        onCoverDragEnd(event);
        onAnnounceDragEnd(event);
      },
      onDragCancel: () => {
        onHandDragCancel();
        onWornDragCancel();
        onCoverDragCancel();
        onAnnounceDragCancel();
      },
    },
    dragCard,
    wornCard,
    coverCard,
    announceCard,
    handPreview,
    dragSize,
    dropReady,
    preview,
  };
}

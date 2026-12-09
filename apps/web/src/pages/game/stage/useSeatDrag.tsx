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
import type { DeckRows } from "../deck/deck";
import { ItemCardFace } from "../deck/ItemCard";
import { type HandDeck, type HandDragCard, useHandDrag } from "../deck/useHandDrag";
import { useWornDrag } from "../deck/useWornDrag";
import { WornCardFace } from "../deck/WornCard";
import { PLAYER_CARD_DROP_ID, playerCardUnder, STAGE_SURFACE_DROP_ID } from "./dropIntent";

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
  /** 此刻拖着的那张手牌 / 那一件。 */
  dragCard: HandDragCard | null;
  wornCard: Item | null;
  handPreview: DeckRows | null;
  dragSize: { width: number; height: number } | null;
  /** 这张手牌此刻能不能落到自己身上。 */
  dropReady: boolean;
  /** 跟着指针走的那张脸，交给 `DragOverlay`。 */
  preview: () => ReactNode;
};

/**
 * 牌桌上的两条拖动：手牌与身上的一件。
 *
 * 落点优先级：玩家那张卡 → 行键 / 手牌行 → 画布底面。那张卡按真实矩形命中
 * （dnd-kit 忽略 transform，会偏半张卡）；画布底面排最后，别处命中时它什么都不算。
 */
export function useSeatDrag({
  deck,
  blocked,
  onEquip,
  onUnequip,
}: {
  deck: HandDeck;
  /** 换装被门禁挡住：落到身上也不穿，身上的那件也拖不动。 */
  blocked: boolean;
  onEquip: (item: Item) => void;
  onUnequip: (item: Item) => void;
}): SeatDrag {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const collisionDetection = useMemo<CollisionDetection>(
    () => (args) => {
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
  } = useHandDrag({ deck, blocked, onEquip });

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

  /** 此刻拖着的这张手牌能不能落到自己身上：能穿、且没被门禁挡住。 */
  const dropReady =
    dragCard?.item !== undefined && dragCard.item.wearableSlot !== undefined && !blocked;

  /** 拖起来的那张卡的浮层：手牌与身上的一件各有各的脸，跟着指针走。 */
  function preview(): ReactNode {
    if (wornCard !== null) {
      return (
        <div className="card card--worn worn-overlay">
          <WornCardFace item={wornCard} />
        </div>
      );
    }
    if (dragCard === null || dragCard.item === undefined) {
      return null;
    }
    return (
      <div className="card card--item hand-overlay" style={dragSize ?? undefined}>
        <ItemCardFace item={dragCard.item} />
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
      },
      onDragOver,
      onDragMove,
      onDragEnd: (event) => {
        onHandDragEnd(event);
        onWornDragEnd(event);
      },
      onDragCancel: () => {
        onHandDragCancel();
        onWornDragCancel();
      },
    },
    dragCard,
    wornCard,
    handPreview,
    dragSize,
    dropReady,
    preview,
  };
}

import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import { cardNodeOf, centerOf, dropCenterOf } from "../stage/dragPoint";
import { emanateDropIntent } from "../stage/dropIntent";
import type { StagePoint } from "../stage/stageView";

/** 桌上的发出牌自己带的落点数据：只标「这一条是它」，脸由草稿给。 */
type EmanateData = { emanate: true };

/** 桌上那张发出牌：拖回手牌撤回，落在画布换位置；与手牌拖动分开认数据。 */
export function useEmanateDrag({
  message,
  placed,
  blocked,
  onMove,
  onWithdraw,
}: {
  /** 草稿里的那次表示：浮层与桌上那张共用。 */
  message: string;
  /** 桌上有没有这张牌；没有就不开始拖动。 */
  placed: boolean;
  /** 此刻能不能动它。 */
  blocked: boolean;
  /** 落在画布上：换到松手那一点（屏幕坐标由页面换算）。 */
  onMove: (point: StagePoint) => void;
  /** 拖回手牌：撤回本次发出。 */
  onWithdraw: () => void;
}) {
  /** 此刻拖着的那个草稿（浮层用）；`null` 就是没在拖。 */
  const [dragged, setDragged] = useState<string | null>(null);
  /** 这一条拖动是不是那张发出牌：空草稿也算拖（`dragged` 会是空串）。 */
  const dragging = useRef(false);
  /** 按下那一刻牌的中心：落点按它加位移算。 */
  const start = useRef<StagePoint | null>(null);

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as EmanateData | undefined;
    if (data?.emanate !== true || !placed) {
      return;
    }
    dragging.current = true;
    start.current = centerOf(cardNodeOf(event.activatorEvent, "[data-emanate-card]"));
    setDragged(message);
  }

  function onDragEnd(event: DragEndEvent) {
    if (!dragging.current) {
      return;
    }
    dragging.current = false;
    setDragged(null);
    const intent = emanateDropIntent({
      overId: event.over === null ? null : String(event.over.id),
      blocked,
    });
    if (intent === "withdraw") {
      onWithdraw();
      return;
    }
    if (intent === "move") {
      const point = dropCenterOf(start.current, event);
      if (point !== null) {
        onMove(point);
      }
    }
  }

  function onDragCancel() {
    dragging.current = false;
    start.current = null;
    setDragged(null);
  }

  return { emanateMessage: dragged, onDragStart, onDragEnd, onDragCancel };
}

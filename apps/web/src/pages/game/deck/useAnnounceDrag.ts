import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import { cardNodeOf, centerOf, dropCenterOf } from "../stage/dragPoint";
import { announceDropIntent } from "../stage/dropIntent";
import type { StagePoint } from "../stage/stageView";

/** 桌上的宣告牌自己带的落点数据：只标「这一条是它」，脸由草稿给。 */
type AnnounceData = { announce: true };

/**
 * 桌上那张宣告牌：拖回手牌是撤回，落在画布上是换位置。
 * 与手牌那套各认各的——这一条拖动不带手牌数据。
 */
export function useAnnounceDrag({
  message,
  placed,
  blocked,
  onMove,
  onWithdraw,
}: {
  /** 草稿里那一句：浮层画的就是它，和桌上那张同一份。 */
  message: string;
  /** 桌上有没有这张牌：没有就不该有拖动开始。 */
  placed: boolean;
  /** 此刻能不能动它（正在提交 / 欠外观）。 */
  blocked: boolean;
  /** 落在画布上：换到松手那一点（屏幕坐标，由页面换算）。 */
  onMove: (point: StagePoint) => void;
  /** 拖回手牌：这一回合不说了。 */
  onWithdraw: () => void;
}) {
  /** 此刻拖着的那个草稿（浮层用）；`null` 就是没在拖。 */
  const [dragged, setDragged] = useState<string | null>(null);
  /** 这一条拖动是不是那张宣告牌：空草稿也算拖（`dragged` 会是空串）。 */
  const dragging = useRef(false);
  /** 按下那一刻牌的中心：落点从它加上位移算。 */
  const start = useRef<StagePoint | null>(null);

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as AnnounceData | undefined;
    if (data?.announce !== true || !placed) {
      return;
    }
    dragging.current = true;
    start.current = centerOf(cardNodeOf(event.activatorEvent, "[data-announce-card]"));
    setDragged(message);
  }

  function onDragEnd(event: DragEndEvent) {
    if (!dragging.current) {
      return;
    }
    dragging.current = false;
    setDragged(null);
    const intent = announceDropIntent({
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

  return { announceMessage: dragged, onDragStart, onDragEnd, onDragCancel };
}

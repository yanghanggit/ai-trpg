import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import { cardNodeOf, centerOf, dropCenterOf } from "../stage/dragPoint";
import { announceDropIntent } from "../stage/dropIntent";
import type { StagePoint } from "../stage/stageView";
import type { ActionCard } from "./card";

/** 桌上的宣告牌自己带的落点数据：它是哪一条拖动，以及浮层该画什么。 */
type AnnounceData = { announce: true; face?: ActionCard };

/**
 * 桌上那张宣告牌：拖回手牌是撤回，落在画布上是换位置。
 * 与手牌那套各认各的——这一条拖动不带手牌数据。
 */
export function useAnnounceDrag({
  card,
  placed,
  blocked,
  onMove,
  onWithdraw,
}: {
  /** 引擎清单里那张宣告：浮层画它的脸。 */
  card: ActionCard | null;
  /** 桌上有没有这张牌：没有就不该有拖动开始。 */
  placed: boolean;
  /** 此刻能不能动它（正在提交 / 欠外观）。 */
  blocked: boolean;
  /** 落在画布上：换到松手那一点（屏幕坐标，由页面换算）。 */
  onMove: (point: StagePoint) => void;
  /** 拖回手牌：这一回合不说了。 */
  onWithdraw: () => void;
}) {
  /** 此刻拖着的牌长什么样（浮层用）。 */
  const [face, setFace] = useState<ActionCard | null>(null);
  /** 这一条拖动是不是那张宣告牌：`face` 可能为空，所以另记一个。 */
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
    setFace(data.face ?? card);
  }

  function onDragEnd(event: DragEndEvent) {
    if (!dragging.current) {
      return;
    }
    dragging.current = false;
    setFace(null);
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
    setFace(null);
  }

  return { announceCard: face, onDragStart, onDragEnd, onDragCancel };
}

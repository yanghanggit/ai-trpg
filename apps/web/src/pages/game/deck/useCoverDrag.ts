import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useRef, useState } from "react";
import { type AnchorItemTarget, coverDropIntent } from "../stage/dropIntent";
import type { ActionCard } from "./card";

/** 盖牌自己带的落点数据：它盖在哪一件上，以及浮层该画什么。 */
export type CoverData = { cover: AnchorItemTarget; face?: ActionCard };

/**
 * 盖在道具上的那张拾取牌：拖下来就是撤回，拖到别的道具上就是改拾那一件。
 *
 * 与手牌那套分开记：这一条拖动不带手牌数据，两条路在 `onDragStart` 里各认各的。
 */
export function useCoverDrag({
  onUnplan,
  onReplan,
}: {
  /** 落在没有接收点的地方：这一回合不再拾取。 */
  onUnplan: () => void;
  /** 落到另一件道具上：改拾那一件。 */
  onReplan: (target: AnchorItemTarget) => void;
}) {
  /** 此刻拖着的盖牌长什么样（浮层用）。 */
  const [face, setFace] = useState<ActionCard | null>(null);
  /** 这一条拖动是不是盖牌：`face` 可能为空，所以另记一个。 */
  const dragging = useRef(false);

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as CoverData | undefined;
    if (data?.cover === undefined) {
      return;
    }
    dragging.current = true;
    setFace(data.face ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    if (!dragging.current) {
      return;
    }
    dragging.current = false;
    setFace(null);
    const target =
      (event.over?.data.current as { pickup?: AnchorItemTarget } | undefined)?.pickup ?? null;
    if (coverDropIntent({ overAnchorItem: target }) === "unplan") {
      onUnplan();
      return;
    }
    if (target !== null) {
      onReplan(target);
    }
  }

  function onDragCancel() {
    dragging.current = false;
    setFace(null);
  }

  return { coverCard: face, onDragStart, onDragEnd, onDragCancel };
}

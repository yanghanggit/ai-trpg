import { type PointerEvent, useRef, useState } from "react";

type DragState = { pointerId: number; x: number; y: number; panX: number; panY: number };

/**
 * 画布的平移：世界以画布中心为原点，拖动只改平移量，不重算任何坐标。
 *
 * 两张画布共用这一套：已知地图（放地方）与当前舞台（放人与锚点）。两者都能拖，
 * 内容比屏幕大时多出来的部分由容器裁掉；将来坐标铺得更开也不用改这里。
 *
 * 节点与按钮自己要吃点击：从它们身上按下时不平移，只在空白处拖。
 */
export function useCanvasPan() {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<DragState | null>(null);

  function startDrag(event: PointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest("button, a, input, select, textarea")) {
      return;
    }
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (active === null || active.pointerId !== event.pointerId) {
      return;
    }
    setPan({
      x: active.panX + event.clientX - active.x,
      y: active.panY + event.clientY - active.y,
    });
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (active === null || active.pointerId !== event.pointerId) {
      return;
    }
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return { pan, dragging, startDrag, moveDrag, endDrag };
}

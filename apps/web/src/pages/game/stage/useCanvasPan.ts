import { type PointerEvent, useCallback, useRef, useState } from "react";

export type PanPoint = { x: number; y: number };

/** 画布还没被拖动时的位置：世界原点落在视口中心。 */
const CENTER: PanPoint = { x: 0, y: 0 };

type DragState = { pointerId: number; x: number; y: number; panX: number; panY: number };

/**
 * 平移量该由谁拿着。
 *
 * 拿着它的那一层要活得比画布久：画布会随「舞台 ⇄ 世界地图」卸载，
 * 看完地图回来视口还在原处，才像是同一张桌子。
 */
export type PanControl = {
  pan: PanPoint;
  /** 玩家拖出来的平移量。 */
  setPan: (next: PanPoint) => void;
  /** 「装下这一刻」摆出来的平移量：不算玩家动过。 */
  fitTo: (next: PanPoint) => void;
  /** 玩家自己动过视口没有。 */
  touched: boolean;
  /** 变一次，画布就按当下的内容重摆一次视口。 */
  fitToken: number;
};

/**
 * 舞台画布的平移量：活在页面里，和卡片位置同一个待遇（见 `useStageLayout`）——
 * 纯界面读数，不落盘、不进投影，重进这一页就按当下的内容重摆一次。
 * `stageId` 变了不追 effect，只是把旧的那份当没写过。
 */
export function useStagePan(stageId: string): PanControl & {
  /** 复位：视口按当下的内容重摆一次。 */
  recenter: () => void;
} {
  const [state, setState] = useState<{ stageId: string; pan: PanPoint; touched: boolean }>({
    stageId,
    pan: CENTER,
    touched: false,
  });
  const [fitToken, setFitToken] = useState(0);
  const mine = state.stageId === stageId ? state : null;
  const setPan = useCallback(
    (next: PanPoint) => setState({ stageId, pan: next, touched: true }),
    [stageId],
  );
  const fitTo = useCallback(
    (next: PanPoint) => setState({ stageId, pan: next, touched: false }),
    [stageId],
  );
  const recenter = useCallback(() => {
    setState({ stageId, pan: CENTER, touched: false });
    setFitToken((token) => token + 1);
  }, [stageId]);

  return {
    pan: mine?.pan ?? CENTER,
    touched: mine?.touched ?? false,
    setPan,
    fitTo,
    fitToken,
    recenter,
  };
}

/**
 * 画布的平移：世界以画布中心为原点，拖动只改平移量，不重算任何坐标。
 *
 * 两张画布共用这一套：已知地图（放地方）与当前舞台（放人与区域）。两者都能拖，
 * 内容比屏幕大时多出来的部分由容器裁掉；将来坐标铺得更开也不用改这里。
 *
 * 不传 `control` 时平移量归自己（地图那张画布就这样：合上再打开回到中央）；
 * 传了就把这份读数交给外面拿（舞台画布的视口要活得比画布久）。
 *
 * 节点与按钮自己要吃点击：从它们身上按下时不平移，只在空白处拖。
 */
export function useCanvasPan(control?: PanControl) {
  const [own, setOwn] = useState<PanPoint>(CENTER);
  const pan = control?.pan ?? own;
  const setPan = control?.setPan ?? setOwn;
  const [dragging, setDragging] = useState(false);
  const drag = useRef<DragState | null>(null);

  function startDrag(event: PointerEvent<HTMLElement>) {
    if (
      (event.target as HTMLElement).closest('button, a, input, select, textarea, [role="button"]')
    ) {
      return;
    }
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    // 拿不到指针（合成事件、没有实现的宿主）也不能让平移直接报错。
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 没捕获到不影响按下的这一下：拖动仍然跟着容器上的事件走。
    }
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
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 本来就没捕获到：不需要放。
    }
  }

  return { pan, dragging, startDrag, moveDrag, endDrag };
}

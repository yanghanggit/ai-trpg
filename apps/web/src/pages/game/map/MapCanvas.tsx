import { type PointerEvent, useMemo, useRef, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { knownMapOf, layoutKnownMap, type MapNode } from "./mapView";

type MapCanvasProps = {
  view: GameView;
  onOpenStage: () => void;
  onOpenExit: (node: MapNode) => void;
  onOpenVisited: () => void;
};

type DragState = { pointerId: number; x: number; y: number; panX: number; panY: number };

/**
 * 已知地图的画布：当前舞台是地图上的一个小点，出口与走过的舞台也是小点。
 *
 * 地图只放「地方」：点 + 名字。环境、锚点与其它细节都不在这里，点开舞台点之后
 * 才由浮窗处理。节点全部来自 `ActorView`，mock 与正式端走同一条路。
 *
 * 世界坐标系以当前舞台为原点，拖动只改平移；地图可以比屏幕大，容器裁掉外面的部分。
 */
export default function MapCanvas({
  view,
  onOpenStage,
  onOpenExit,
  onOpenVisited,
}: MapCanvasProps) {
  const map = useMemo(() => knownMapOf(view), [view]);
  const positions = useMemo(() => layoutKnownMap(map), [map]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<DragState | null>(null);

  const current = map.nodes.find((node) => node.kind === "current");
  if (current === undefined) {
    return null;
  }
  const leaves = map.nodes.filter((node) => node.kind !== "current");
  const placeOf = (node: MapNode) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 };
    return { left: position.x, top: position.y };
  };

  function startDrag(event: PointerEvent<HTMLElement>) {
    // 节点与按钮自己要吃点击：从它们身上按下时不平移，只在空白处拖。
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

  return (
    <section
      className={dragging ? "map map--dragging" : "map"}
      aria-label="已知地图"
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div className="map__world" style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        <svg className="map__edges" width="1" height="1" aria-hidden="true">
          {map.edges.map((edge) => {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (from === undefined || to === undefined) {
              return null;
            }
            return (
              <line
                key={`${edge.from}->${edge.to}`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className={edge.passage === "sealed" ? "map-edge map-edge--sealed" : "map-edge"}
              />
            );
          })}
        </svg>

        <button
          type="button"
          className="map-marker map-marker--current"
          style={placeOf(current)}
          aria-label={`此刻 ${view.stage.name}`}
          onClick={onOpenStage}
        >
          <span className="map-marker__icon" aria-hidden="true" />
          <span className="map-marker__name">{view.stage.name}</span>
        </button>

        {leaves.map((node) => (
          <button
            key={node.id}
            type="button"
            className={`map-marker map-marker--${node.kind}`}
            style={placeOf(node)}
            aria-label={`${node.kind === "sealed" ? "封着" : node.kind === "visited" ? "去过" : "出口"} ${node.name}`}
            onClick={() => (node.kind === "visited" ? onOpenVisited() : onOpenExit(node))}
          >
            <span className="map-marker__icon" aria-hidden="true" />
            <span className="map-marker__name">{node.name}</span>
            {node.ref === null ? null : (
              <span className="map-marker__ref" aria-hidden="true">
                {node.ref}
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

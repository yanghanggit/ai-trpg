import { useMemo } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { useCanvasPan } from "../useCanvasPan";
import { knownMapOf, layoutKnownMap, type MapNode } from "./mapView";

const headcountOf = (node: MapNode): number => node.headcount ?? 0;

/** 节点上写什么：有名字写名字，没名字就写它现在唯一的脸——编号。 */
const labelOf = (node: MapNode): string => node.name ?? node.ref ?? "#?";

/** 那边有几个人：封着的路一无所知，就不写，别拿 0 冒充「看过了」。 */
function Headcount({ node }: { node: MapNode }) {
  if (node.headcount === null) {
    return null;
  }
  return (
    <span className="map-marker__count" aria-hidden="true">
      {node.headcount} 人
    </span>
  );
}

/**
 * 封着的通路在中间画一小段横杠：虚线说「不是路」，横杠说「过不去」。
 * 与那条线正交，长度固定 16，中点落在线上。
 */
function barAt(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const half = 8;
  const px = (-dy / length) * half;
  const py = (dx / length) * half;
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  return { x1: mx - px, y1: my - py, x2: mx + px, y2: my + py };
}

type MapCanvasProps = {
  view: GameView;
  /** 点当前舞台那个点：回到舞台画布（它已经在看了）。 */
  onOpenStage: () => void;
  onOpenExit: (node: MapNode) => void;
};

/**
 * 已知地图的画布：当前舞台是地图上的一个小点，出口与走过的舞台也是小点。
 *
 * 地图只放「地方」：点 + 名字。环境、锚点与其它细节都不在这里，点开舞台点之后
 * 才由浮窗处理。节点全部来自 `ActorView`，mock 与正式端走同一条路。
 *
 * 世界坐标系以当前舞台为原点，拖动只改平移；地图可以比屏幕大，容器裁掉外面的部分。
 * 它是画布右上角那颗键切出来的第二张画布：舞台 ⇄ 世界地图，同一个槽位。
 */
export default function MapCanvas({ view, onOpenStage, onOpenExit }: MapCanvasProps) {
  const map = useMemo(() => knownMapOf(view), [view]);
  const positions = useMemo(() => layoutKnownMap(map), [map]);
  const canvas = useCanvasPan();

  const current = map.nodes.find((node) => node.kind === "current");
  if (current === undefined) {
    return null;
  }
  const leaves = map.nodes.filter((node) => node.kind !== "current");
  const placeOf = (node: MapNode) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 };
    return { left: position.x, top: position.y };
  };

  return (
    <section
      className={canvas.dragging ? "map map--dragging" : "map"}
      aria-label="已知地图"
      onPointerDown={canvas.startDrag}
      onPointerMove={canvas.moveDrag}
      onPointerUp={canvas.endDrag}
      onPointerCancel={canvas.endDrag}
      onLostPointerCapture={canvas.endDrag}
    >
      <div
        className="map__world"
        style={{ transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px)` }}
      >
        <svg className="map__edges" width="1" height="1" aria-hidden="true">
          {map.edges.map((edge) => {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (from === undefined || to === undefined) {
              return null;
            }
            const sealed = edge.passage === "sealed";
            return (
              <g key={`${edge.from}->${edge.to}`}>
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  className={sealed ? "map-edge map-edge--sealed" : "map-edge"}
                />
                {sealed ? (
                  <line {...barAt(from, to)} className="map-edge map-edge--sealed map-edge--bar" />
                ) : null}
              </g>
            );
          })}
        </svg>

        <button
          type="button"
          className="map-marker map-marker--current"
          style={placeOf(current)}
          aria-label={`此刻 ${view.stage.name} · ${headcountOf(current)} 人`}
          onClick={onOpenStage}
        >
          <span className="map-marker__icon" aria-hidden="true" />
          <span className="map-marker__name">{view.stage.name}</span>
          <Headcount node={current} />
        </button>

        {leaves.map((node) => {
          const content = (
            <>
              <span className="map-marker__icon" aria-hidden="true" />
              <span className="map-marker__name">{labelOf(node)}</span>
              {/* 没名字时编号就是标签本身，不再重复一遍。 */}
              {node.ref === null || node.name === null ? null : (
                <span className="map-marker__ref" aria-hidden="true">
                  {node.ref}
                </span>
              )}
              <Headcount node={node} />
            </>
          );
          const className = `map-marker map-marker--${node.kind}${
            node.name === null ? " map-marker--unnamed" : ""
          }`;
          // 走过的舞台只画出来：它是来路，不是可以再点进去的入口。
          return node.kind === "visited" ? (
            <span key={node.id} className={className} style={placeOf(node)}>
              {content}
            </span>
          ) : (
            <button
              key={node.id}
              type="button"
              className={className}
              style={placeOf(node)}
              aria-label={`${node.kind === "sealed" ? "封着" : "出口"} ${labelOf(node)}${
                node.headcount === null ? "" : ` · ${node.headcount} 人`
              }`}
              onClick={() => onOpenExit(node)}
            >
              {content}
            </button>
          );
        })}
      </div>
    </section>
  );
}

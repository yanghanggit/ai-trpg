import { useMemo } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { useCanvasPan } from "../useCanvasPan";
import { knownMapOf, layoutKnownMap, type MapEdge, type MapNode } from "./mapView";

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
 * 单向的通路在中间画一个小箭头：线是「有条路」，箭头是「只从那一头过来」。
 * 两头都通的时候不画——没有方向要说。
 */
function arrowAt(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const size = 7;
  const tip = `${mx + ux * size},${my + uy * size}`;
  const baseX = mx - ux * size * 0.4;
  const baseY = my - uy * size * 0.4;
  const left = `${baseX - uy * size * 0.6},${baseY + ux * size * 0.6}`;
  const right = `${baseX + uy * size * 0.6},${baseY - ux * size * 0.6}`;
  return `${tip} ${left} ${right}`;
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

/** 一条边能走的方向：单向时箭头指向能走的那一头。 */
function walkable(
  edge: MapEdge,
  one: { x: number; y: number },
  other: { x: number; y: number },
): [{ x: number; y: number }, { x: number; y: number }] {
  return edge.passable === "b" ? [other, one] : [one, other];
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
 * 地图只放「地方」与「地方之间的路」：点 + 名字 + 一条线。环境、锚点与其它细节
 * 都不在这里，点开舞台点之后才由浮窗处理。节点与通路都来自 `ActorView`，mock 与
 * 正式端走同一条路。
 *
 * 世界原点固定在画布中心（开局那一间就在那儿），拖动只改平移，换屋子不重排：
 * 去处按到访序号落位，只有「此刻能往哪儿走」的临时节点跟着当前舞台。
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
            const one = positions.get(edge.a);
            const other = positions.get(edge.b);
            if (one === undefined || other === undefined) {
              return null;
            }
            const [from, to] = walkable(edge, one, other);
            return (
              <g key={`${edge.a}|${edge.b}`}>
                <line
                  x1={one.x}
                  y1={one.y}
                  x2={other.x}
                  y2={other.y}
                  className={edge.state === "sealed" ? "map-edge map-edge--sealed" : "map-edge"}
                />
                {edge.state === "sealed" ? (
                  <line
                    {...barAt(one, other)}
                    className="map-edge map-edge--sealed map-edge--bar"
                  />
                ) : null}
                {edge.state === "oneway" ? (
                  <polygon points={arrowAt(from, to)} className="map-edge map-edge--arrow" />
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
          const className = `map-marker map-marker--${node.kind}`;
          // 每一处都能点开看一眼：地名、编号，以及它与此刻之间那条路。
          return (
            <button
              key={node.id}
              type="button"
              className={className}
              style={placeOf(node)}
              aria-label={`${node.link?.state === "sealed" ? "封着" : "通路"} ${labelOf(node)}${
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

import {
  type Edge,
  type EdgeProps,
  getStraightPath,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useInternalNode,
  useReactFlow,
  useViewportStore,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";
import { knownMapOf, layoutKnownMap, type MapEdge, type MapNode } from "./mapView";

/** 节点上写什么：有名字写名字，没名字写展示占位。 */
const labelOf = (node: MapNode): string => node.name ?? node.displayLabel;

type PlaceData = { place: MapNode };
type PassageData = { passage: MapEdge };

type PlaceNode = Node<PlaceData, "place">;
type PassageEdge = Edge<PassageData, "passage">;

/**
 * 一个地方：地图上的小胶囊。
 *
 * 两个不可见的端口只为让 xyflow 知道这条边挂在哪个节点上；线本身不走端口，
 * 由 `PassageEdge` 自己算两个中心的连线——我们的图没有「端口」这个概念。
 */
function PlaceNodeView({ data }: NodeProps<PlaceNode>) {
  const { place } = data;
  return (
    <>
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="out" isConnectable={false} />
      <button
        type="button"
        className={`map-marker map-marker--${place.kind} nodrag`}
        aria-label={`${place.kind === "current" ? "此刻" : place.link?.state === "sealed" ? "封着" : "通路"} ${labelOf(place)}${
          place.headcount === null ? "" : ` · ${place.headcount} 人`
        }`}
      >
        <span className="map-marker__icon" aria-hidden="true" />
        <span className="map-marker__name">{labelOf(place)}</span>
        {/* 没名字时展示占位就是标签本身，不再重复序号。 */}
        {place.name === null ? null : (
          <span className="map-marker__ref" aria-hidden="true">
            {place.stageSeq}
          </span>
        )}
        {place.headcount === null ? null : (
          <span className="map-marker__count" aria-hidden="true">
            {place.headcount} 人
          </span>
        )}
      </button>
    </>
  );
}

/** 中点坐标与方向单位向量：箭头与横杠都画在这里。 */
function midpointBetween(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: (from.x + to.x) / 2,
    y: (from.y + to.y) / 2,
    ux: dx / length,
    uy: dy / length,
  };
}

/**
 * 单向的通路在中间画一个小箭头：线是「有条路」，箭头是「只从那一头过来」。
 * 两头都通的时候不画——没有方向要说。
 */
function arrowAt(from: { x: number; y: number }, to: { x: number; y: number }) {
  const { x, y, ux, uy } = midpointBetween(from, to);
  const size = 7;
  const tip = `${x + ux * size},${y + uy * size}`;
  const baseX = x - ux * size * 0.4;
  const baseY = y - uy * size * 0.4;
  const left = `${baseX - uy * size * 0.6},${baseY + ux * size * 0.6}`;
  const right = `${baseX + uy * size * 0.6},${baseY - ux * size * 0.6}`;
  return `${tip} ${left} ${right}`;
}

/**
 * 封着的通路在中间画一小段横杠：虚线说「不是路」，横杠说「过不去」。
 * 与那条线正交，长度固定 16，中点落在线上。
 */
function barAt(from: { x: number; y: number }, to: { x: number; y: number }) {
  const { x, y, ux, uy } = midpointBetween(from, to);
  const half = 8;
  return {
    x1: x - uy * half,
    y1: y + ux * half,
    x2: x + uy * half,
    y2: y - ux * half,
  };
}

/**
 * 一条通路：一对舞台一条直线，通不通、哪头通都读在线本身上。
 *
 * 连线画在两个节点的中心之间，不落在端口上——地图上的地方没有「接口」，
 * 端口只是给 xyflow 记账用的。
 */
function PassageEdgeView({ data, source, target }: EdgeProps<PassageEdge>) {
  const here = useInternalNode(source);
  const there = useInternalNode(target);
  const passage = data?.passage;
  if (here === undefined || there === undefined || passage === undefined) {
    return null;
  }

  // 位置是左上角（`nodeOrigin` 已经把中心折算进去），尺寸要自己加回来才是中心。
  const centerOf = (node: typeof here) => ({
    x: node.internals.positionAbsolute.x + (node.measured?.width ?? 0) / 2,
    y: node.internals.positionAbsolute.y + (node.measured?.height ?? 0) / 2,
  });
  const one = centerOf(here);
  const other = centerOf(there);
  const sealed = passage.state === "sealed";
  const [line] = getStraightPath({
    sourceX: one.x,
    sourceY: one.y,
    targetX: other.x,
    targetY: other.y,
  });

  return (
    <>
      <path d={line} className={`map-edge${sealed ? " map-edge--sealed" : ""}`} />
      {passage.state === "oneway" ? (
        <polygon
          className="map-edge map-edge--arrow"
          points={arrowAt(
            passage.passable === "b" ? other : one,
            passage.passable === "b" ? one : other,
          )}
        />
      ) : null}
      {sealed ? (
        <line className="map-edge map-edge--sealed map-edge--bar" {...barAt(one, other)} />
      ) : null}
    </>
  );
}

/** `nodeTypes` / `edgeTypes` 必须是模块级常量：每次渲染新建一份，xyflow 会把整张图重挂。 */
const nodeTypes = { place: PlaceNodeView };
const edgeTypes = { passage: PassageEdgeView };

/**
 * 世界原点落在视口中心：开局那一间就在画布正中间。
 *
 * 只在第一次量到画布尺寸时设一次——之后换屋子、重开地图，看到的还是同一张图，
 * 位置不跳（布局本身与「当前在哪」无关，见 `layoutKnownMap`）。
 */
function CenterOnOrigin() {
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const { setViewport } = useReactFlow();
  const done = useRef(false);

  useEffect(() => {
    if (done.current || width === 0 || height === 0) {
      return;
    }
    done.current = true;
    void setViewport({ x: width / 2, y: height / 2, zoom: 1 });
  }, [setViewport, width, height]);

  return null;
}

type MapCanvasProps = {
  view: GameView;
  /** 没去过的舞台补真名；关着时照投影写展示占位。 */
  trueStageNameOf?: StageTrueNameOf | null;
  /** 点当前舞台那个点：回到舞台画布（它已经在看了）。 */
  onOpenStage: () => void;
  onOpenExit: (node: MapNode) => void;
};

/**
 * 已知地图的画布：一张 xyflow 的图，节点是地方、边是它们之间真实存在的通路。
 *
 * 地图只放「地方」与「地方之间的路」：点 + 名字 + 一条线。环境、锚点与其它细节
 * 都不在这里，点开舞台点之后才由浮窗处理。节点与通路都来自 `ActorView`，mock 与
 * 正式端走同一条路。
 *
 * 坐标不由库算：`layoutKnownMap` 给（纯函数，换屋子不重排），库只管视口与交互
 * （拖动、缩放、命中）。节点不可拖——位置稳定是这张图的需求。
 */
export default function MapCanvas({
  view,
  trueStageNameOf = null,
  onOpenStage,
  onOpenExit,
}: MapCanvasProps) {
  const map = useMemo(() => knownMapOf(view, trueStageNameOf), [view, trueStageNameOf]);
  const positions = useMemo(() => layoutKnownMap(map), [map]);

  const nodes = useMemo<PlaceNode[]>(
    () =>
      map.nodes.map((place) => ({
        id: place.id,
        type: "place" as const,
        position: positions.get(place.id) ?? { x: 0, y: 0 },
        data: { place },
        draggable: false,
        selectable: false,
      })),
    [map, positions],
  );

  const edges = useMemo<PassageEdge[]>(
    () =>
      map.edges.map((passage) => ({
        id: `${passage.a}|${passage.b}`,
        type: "passage" as const,
        source: passage.a,
        target: passage.b,
        sourceHandle: "out",
        targetHandle: "in",
        data: { passage },
        selectable: false,
      })),
    [map],
  );

  const openPlace = useCallback(
    (place: MapNode) => {
      if (place.kind === "current") {
        onOpenStage();
        return;
      }
      onOpenExit(place);
    },
    [onOpenExit, onOpenStage],
  );

  return (
    <section className="map" aria-label="已知地图">
      <ReactFlowProvider>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodeOrigin={[0.5, 0.5]}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          elementsSelectable={false}
          minZoom={0.5}
          maxZoom={1.6}
          // 不传 `preventScrolling={false}`：那一档的语义是「滚轮留给页面」，库会顺手把滚轮缩放
          // 也关掉（只留 ctrl + 滚轮）。这张图占满一屏，滚轮就该缩它。
          forceColorMode="dark"
          // 节点自己是个按钮：点它交给按钮，别让 xyflow 再挑一次停靠点。
          onNodeClick={(_event, node) => openPlace(node.data.place)}
        >
          <CenterOnOrigin />
        </ReactFlow>
      </ReactFlowProvider>
    </section>
  );
}

import type { GameView } from "../../../features/games/useGameView";

/**
 * 玩家已知的地图：从观看者投影组装，不查上帝视角。
 *
 * 节点只有三类来源：当前舞台、它此刻能看见的出口、这个角色走过的舞台。
 * 走过的舞台之间不猜路——没有边的事实就不画边；未探索的舞台、别的舞台的人
 * 与隐匿者都不在这张图上。
 */
export type MapNodeKind = "current" | "exit" | "sealed" | "visited";

export type MapNode = {
  id: string;
  /** 名字只有去过的地方才有；没去过的出口只是「那边有个方向」，名字是 `null`。 */
  name: string | null;
  kind: MapNodeKind;
  /** 出口的引用（`#4`）；其它节点没有。 */
  ref: string | null;
  /** 那边此刻看得见几个人；没去过、封着的路都是一无所知，所以是 `null`。 */
  headcount: number | null;
};

export type MapEdge = {
  from: string;
  to: string;
  passage: "open" | "sealed";
};

export type KnownMap = {
  currentId: string;
  nodes: MapNode[];
  edges: MapEdge[];
};

/** 一局在玩家眼里已知的那部分地图。 */
export function knownMapOf(view: GameView): KnownMap {
  const currentId = view.stage.id;
  const nodes: MapNode[] = [
    {
      id: currentId,
      name: view.stage.name,
      kind: "current",
      ref: null,
      headcount: view.stage.actors.length,
    },
  ];
  const seen = new Set([currentId]);
  const edges: MapEdge[] = [];

  const addExit = (
    id: string,
    name: string | null,
    ref: string | null,
    passage: "open" | "sealed",
    headcount: number | null,
  ) => {
    if (!seen.has(id)) {
      seen.add(id);
      nodes.push({ id, name, kind: passage === "sealed" ? "sealed" : "exit", ref, headcount });
    }
    edges.push({ from: currentId, to: id, passage });
  };

  for (const exit of view.stage.exits) {
    addExit(exit.stageId, exit.name, exit.ref, "open", exit.headcount);
  }
  for (const exit of view.stage.sealedExits) {
    addExit(exit.stageId, exit.name, null, "sealed", null);
  }
  // 走过的舞台里，已经在出口上的那几座不重复画：出口节点已经代表了它。
  for (const place of view.visitedStages) {
    if (seen.has(place.stageId)) {
      continue;
    }
    seen.add(place.stageId);
    nodes.push({
      id: place.stageId,
      name: place.name,
      kind: "visited",
      ref: null,
      headcount: place.headcount,
    });
  }

  return { currentId, nodes, edges };
}

export type MapPosition = { x: number; y: number };

const EXIT_RADIUS = 300;
/** 出口只摆右半边：左边留给「走过的舞台」，两张表不互相挤。 */
const EXIT_SPREAD_DEG = 90;
const VISITED_X = -300;
const VISITED_GAP = 84;

/**
 * 已知地图的坐标：确定性纯函数，同一份输入永远算出同一张图。
 *
 * 当前舞台固定在原点，画布以它为中心；出口在右半边按扇形排，走过的舞台在左边
 * 一列。坐标不进契约，也不存状态——刷新后节点不跳。
 */
export function layoutKnownMap(map: KnownMap): Map<string, MapPosition> {
  const positions = new Map<string, MapPosition>();
  positions.set(map.currentId, { x: 0, y: 0 });

  const exits = map.nodes.filter((node) => node.kind === "exit" || node.kind === "sealed");
  exits.forEach((node, index) => {
    // 两个出口时收窄到 ±30°：扇面太陡会把节点顶出画布的上下边。
    const degrees =
      exits.length === 1
        ? 0
        : exits.length === 2
          ? -30 + index * 60
          : -EXIT_SPREAD_DEG / 2 + (index * EXIT_SPREAD_DEG) / (exits.length - 1);
    const angle = (degrees * Math.PI) / 180;
    positions.set(node.id, {
      x: Math.cos(angle) * EXIT_RADIUS,
      // 竖着压一点，扇面不至于太陡。
      y: Math.sin(angle) * EXIT_RADIUS * 0.8,
    });
  });

  const visited = map.nodes.filter((node) => node.kind === "visited");
  const top = -((visited.length - 1) / 2) * VISITED_GAP;
  visited.forEach((node, index) => {
    positions.set(node.id, { x: VISITED_X, y: top + index * VISITED_GAP });
  });

  return positions;
}

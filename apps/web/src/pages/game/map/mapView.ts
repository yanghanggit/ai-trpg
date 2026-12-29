import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";

/**
 * 玩家已知的那张世界地图：从观看者投影组装，不查上帝视角。
 *
 * 它画的是「世界的连通」而不是「我旁边的门」：去过的地方之间，站在任何一头看过的
 * 通路都在图上，画成边。哪一格是我现在所在，只是高亮，不影响图。
 *
 * 没去过的地方也在图上——它们本来就客观存在——只有舞台序号与展示占位：名字与人数
 * 都还没到知道的时候；调试真名由 `trueStageNameOf` 补。有名字写名字，没名字写
 * `未探明地点#舞台序号`。
 */
export type MapNodeKind = "current" | "visited" | "unknown";

export type MapNode = {
  id: string;
  /** 名字只有去过的地方才有；调试真名由调用方补。 */
  name: string | null;
  kind: MapNodeKind;
  /** 舞台序号，永远在。 */
  stageSeq: number;
  /** 展示文案。 */
  displayLabel: string;
  /** 那边此刻看得见几个人；没去过的一无所知，所以是 `null`。 */
  headcount: number | null;
  /** 与此刻所在之间的那条路；不与此刻相邻就是 `null`。 */
  link: MapEdge | null;
  /**
   * 在到访表里的序号：去过的地方靠它落位，同一个地方永远是同一个点。
   * 没去过的是 `null`，位置只是挂在看得见它的那一头旁边。
   */
  visitIndex: number | null;
};

/** 一条通路；方向照实给（同一条通道两头各自可以通、可以封）。 */
export type MapPassage = { from: string; to: string; passage: "open" | "sealed" };

/**
 * 画一条线要用的摘要：一对舞台只画一条线。
 *
 * `both` 两头都通；`partial` 只见过这一头的门（那头的门还没见过，不等于单向）；
 * `oneway` 一头的门通着、另一头封着，`passable` 说能走的是哪一头；`sealed` 过不去。
 */
export type MapEdge = {
  a: string;
  b: string;
  state: "both" | "partial" | "oneway" | "sealed";
  /** `oneway` 时能走的方向：`a` 是 a→b，`b` 是 b→a。 */
  passable?: "a" | "b";
};

export type KnownMap = {
  currentId: string;
  nodes: MapNode[];
  edges: MapEdge[];
};

/** 一对舞台的键：小 id 在前，两个方向落进同一格。 */
const pairKey = (one: string, other: string): [string, string] =>
  one < other ? [one, other] : [other, one];

/** 把有向的通路叠成一对一条：两头各自通不通，决定了这条线长什么样。 */
export function edgePairsOf(passages: readonly MapPassage[]): MapEdge[] {
  const pairs = new Map<string, { a: string; b: string; open: Set<string>; sealed: Set<string> }>();

  for (const passage of passages) {
    const [a, b] = pairKey(passage.from, passage.to);
    const key = `${a}|${b}`;
    const pair = pairs.get(key) ?? { a, b, open: new Set<string>(), sealed: new Set<string>() };
    (passage.passage === "open" ? pair.open : pair.sealed).add(passage.from);
    pairs.set(key, pair);
  }

  return [...pairs.values()].map(({ a, b, open, sealed }) => {
    const openFrom = open.has(a);
    const openTo = open.has(b);
    if (openFrom && openTo) {
      return { a, b, state: "both" };
    }
    if (openFrom || openTo) {
      const there = openFrom ? b : a;
      // 另一头封着才算单向；那头连门都没见过，就只是「只看见这一头」。
      return sealed.has(there)
        ? { a, b, state: "oneway", passable: openFrom ? "a" : "b" }
        : { a, b, state: "partial" };
    }
    return { a, b, state: "sealed" };
  });
}

/** 一局在玩家眼里已知的那部分世界；`trueStageNameOf` 给没去过的舞台补调试真名。 */
export function knownMapOf(
  view: GameView,
  trueStageNameOf: StageTrueNameOf | null = null,
): KnownMap {
  const currentId = view.stage.id;
  const edges = edgePairsOf(view.knownWorld.passages);
  let visitIndex = 0;

  const nodes = view.knownWorld.places.map((place): MapNode => {
    const kind: MapNodeKind =
      place.stageId === currentId ? "current" : place.visited ? "visited" : "unknown";
    const link =
      edges.find(
        (edge) =>
          (edge.a === currentId && edge.b === place.stageId) ||
          (edge.b === currentId && edge.a === place.stageId),
      ) ?? null;
    return {
      id: place.stageId,
      name: place.name ?? trueStageNameOf?.(place.stageId)?.name ?? null,
      kind,
      stageSeq: place.stageSeq,
      displayLabel: place.displayLabel,
      headcount: place.headcount,
      link,
      // 到访表只追加、不重排，所以序号一经分配就不再变。
      visitIndex: place.visited ? visitIndex++ : null,
    };
  });

  return { currentId, nodes, edges };
}

export type MapPosition = { x: number; y: number };

const EXIT_RADIUS = 220;
/** 出口绕当前舞台摆右扇面：那是「此刻能往哪儿走」，不是地图的骨架。 */
const EXIT_SPREAD_DEG = 90;
/** 去过的地方排成圈：一处一个位，一圈六处，满了往外一圈。 */
const VISIT_RING = 280;
const VISIT_PER_RING = 6;

/**
 * 一个到访序号坐在哪：只跟序号有关，与「现在站在哪儿」「一共去过几处」都无关。
 *
 * 序号 0 是开局那间，一直在画布原点；之后顺时针一排六个，外圈错开半格。
 */
function visitSlot(index: number): MapPosition {
  if (index <= 0) {
    return { x: 0, y: 0 };
  }
  const ring = Math.ceil(index / VISIT_PER_RING);
  const seat = (index - 1) % VISIT_PER_RING;
  // 外圈错开半个格：不压在里圈的缝上。
  const degrees = seat * (360 / VISIT_PER_RING) + (ring % 2 === 0 ? 30 : 0);
  const angle = (degrees * Math.PI) / 180;
  const radius = VISIT_RING * ring;
  // 竖着压一点，图不至于又高又窄。
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius * 0.8 };
}

/**
 * 已知地图的坐标：确定性纯函数，同一份输入永远算出同一张图。
 *
 * 位置只回答「这是个固定的地方」：去过的地方按到访序号落位，到访表只追加、不重排，
 * 所以一座舞台露过一次就永远钉在同一个点上。没去过的没有到访序号，就挂在看得见
 * 它的那一头旁边——那是它在图上的临时落点，去过之后才换成它的固定位。
 *
 * 坐标不进契约，也不存状态——刷新、重进世界地图，看到的都是同一张图。
 */
export function layoutKnownMap(map: KnownMap): Map<string, MapPosition> {
  const positions = new Map<string, MapPosition>();

  for (const node of map.nodes) {
    if (node.visitIndex !== null) {
      positions.set(node.id, visitSlot(node.visitIndex));
    }
  }

  // 没去过的：挂在连着它的、序号最小的那座去过的舞台旁边，几个同组的排成一扇。
  const siblings = new Map<string, string[]>();
  for (const node of map.nodes) {
    if (node.visitIndex !== null) {
      continue;
    }
    const origin = clusterOriginFor(map, node.id, positions);
    const list = siblings.get(origin);
    if (list === undefined) {
      siblings.set(origin, [node.id]);
    } else {
      list.push(node.id);
    }
  }

  for (const [origin, ids] of siblings) {
    const center = positions.get(origin) ?? { x: 0, y: 0 };
    // 从画布中心往外摊：原点在中心时朝右，其余时候把扇面摆到它外侧。
    const outward = Math.hypot(center.x, center.y) < 1 ? 0 : Math.atan2(center.y, center.x);
    ids.forEach((id, index) => {
      const degrees =
        ids.length === 1
          ? 0
          : ids.length === 2
            ? -30 + index * 60
            : -EXIT_SPREAD_DEG / 2 + (index * EXIT_SPREAD_DEG) / (ids.length - 1);
      const angle = outward + (degrees * Math.PI) / 180;
      positions.set(id, {
        x: center.x + Math.cos(angle) * EXIT_RADIUS,
        y: center.y + Math.sin(angle) * EXIT_RADIUS * 0.8,
      });
    });
  }

  return positions;
}

/**
 * 一座没去过的地方该挂在谁旁边：优先挂在「此刻」——那是它此刻唯一的意思，
 * 「从这儿过去」；不挨着此刻，就挂到连着它、序号最小的那处去过的舞台。
 */
function clusterOriginFor(
  map: KnownMap,
  id: string,
  positions: ReadonlyMap<string, MapPosition>,
): string {
  const nextTo = map.edges
    .flatMap((edge) => (edge.a === id ? [edge.b] : edge.b === id ? [edge.a] : []))
    .filter((other) => positions.has(other));
  if (nextTo.includes(map.currentId)) {
    return map.currentId;
  }
  return nextTo.sort((one, other) => indexOf(map, one) - indexOf(map, other))[0] ?? map.currentId;
}

/** 到访序号；没去过的排在有号之后（只用于挑归属，不用于落位）。 */
const indexOf = (map: KnownMap, id: string): number =>
  map.nodes.find((node) => node.id === id)?.visitIndex ?? Number.MAX_SAFE_INTEGER;

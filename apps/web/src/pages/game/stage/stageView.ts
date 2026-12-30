import type { GameView } from "../../../features/games/useGameView";

/**
 * 舞台画布上的坐标：确定性纯函数，同一份投影永远摆出同一张画布。
 *
 * 世界原点在画布中心：舞台胶囊钉在桌心，通路板分列桌心上下两带，屋里的区域与在场角色
 * 分列两侧——三者的位置互不相邻，所以永远不叠。
 * 坐标不进契约、也不存状态：换一份投影才重排（拖动只改视口）。
 *
 * 这是**初始**排布：角色卡与区域板可以被玩家拖到别处，那份覆盖活在页面里（`useStageLayout`），
 * 不回来改这里——所以同一份投影永远还是摆出同一张画布。
 */
export type StagePoint = { x: number; y: number };

export type StageLayout = {
  scene: StagePoint;
  zones: Map<string, StagePoint>;
  /** 通路整组（标题便签 + 板）的中心。 */
  gates: Map<string, StagePoint>;
  /** 通路默认卡槽的中心：落点命中与攒下后嵌槽读它。 */
  gateSlots: Map<string, StagePoint>;
  actors: Map<string, StagePoint>;
};

/** 牌面的宽基准（`--card-w` 的上限）与高宽比（`--card-ratio`）：画布角色卡按它们推高。 */
const CARD_MAX_W = 152;
const CARD_RATIO = 10 / 7;
/** 画布那一档的缩放，与 CSS 的 `--card-zoom-stage` 同一个数；这里只用它算列间距。 */
const STAGE_CARD_SCALE = 0.84;
/** 两张卡之间留一条缝。 */
const CARD_GAP = 14;
/**
 * 列内相邻两个点的间距：屋里的区域与角色卡同尺寸，所以两列读同一个数。
 *
 * 间距按卡片的**最大**宽度算：窗口窄时卡变小，缝变宽一点，但两列永远不会叠在一起。
 * 取整只是为了让排布坐标读起来干净（半像素不影响什么）。
 */

/** 画布上一张卡的世界尺寸：角色卡、通路默认槽与板上的道具卡同比例同档缩放，命中判定也读这两个数。 */
export const STAGE_CARD_SIZE = {
  width: CARD_MAX_W * STAGE_CARD_SCALE,
  height: CARD_MAX_W * STAGE_CARD_SCALE * CARD_RATIO,
} as const;

const ACTOR_GAP = Math.round(STAGE_CARD_SIZE.height + CARD_GAP);

/** 屋内一列的中心略高于桌心：给底部手牌带留出余量。 */
const ROOM_Y = -28;
/** 舞台胶囊的占位框：实际宽度随名字与人数变，这里按 CSS 的 `max-width: 240px` 留。 */
export const CAPSULE_SIZE = { width: 240, height: 48 } as const;
/** 桌心那一圈空地：两侧的列从胶囊框往外再让这么宽。 */
export const CAPSULE_RADIUS = 120;
/** 那一圈空地的横向外沿。 */
const CLEAR_X = CAPSULE_SIZE.width / 2 + CAPSULE_RADIUS;
/** 两侧的列与通路板之间的缝（板比空地还宽时才用得上）。 */
const SIDE_GAP = 40;
/** 上下两组之间。 */
const ROOM_GAP = 16;
/**
 * 盖牌预留：与 CSS 的 `--cover-dx` / `--cover-dy` / `--cover-slack` 同一组数。
 * 区域板的右下内距永远含这一块，所以盖牌出现与否不改变板的面积。
 * 对话草稿压在卡上的偏移用同一组（见 `StageCanvas` 的 `pileStyle`）。
 */
export const COVER_DX = 0.2;
export const COVER_DY = 0.5;
const COVER_SLACK = 0.1;
const COVER_RIGHT = (COVER_DX + COVER_SLACK) * STAGE_CARD_SIZE.width;
/** 区域板上的盖牌比通路屉里的压得浅一档。 */
const ZONE_COVER_DY = 0.35;
const ZONE_COVER_SLACK = 0.1;
const ZONE_COVER_BOTTOM = (ZONE_COVER_DY + ZONE_COVER_SLACK) * STAGE_CARD_SIZE.width;
/** 区域板的内距与卡位之间的缝（与 CSS 的 `--zone-pad` / 卡位 gap 同一组数）。 */
const ZONE_BOARD_PAD = 12 * STAGE_CARD_SCALE;
const ZONE_SLOT_GAP = 12 * STAGE_CARD_SCALE;
/** 区域板与上方名字便签之间的缝。 */
const ZONE_TITLE_GAP = 8 * STAGE_CARD_SCALE;
/** 名字便签的高度（与 CSS 的 `.stage-title` 同高）。 */
export const ZONE_TITLE_HEIGHT = 30 * STAGE_CARD_SCALE;
/** 通路板整组与桌心胶囊框之间的缝。 */
const PASSAGE_GAP = 56;
/** 同一带里相邻两组通路板之间的缝。 */
const PASSAGE_BOARD_GAP = 32;
/** 一列通路板最宽多少；更多时挤紧，板不缩。 */
const PASSAGE_BAND = 520;

/** 落点离槽心多远算进槽。 */
const DROP_SLOP = 14;

/** 落点所在的那只卡槽：够攒一个「走」的计划（通路本身与它第一条通着的那条通道）。 */
export type PassageHit = {
  gateKey: string;
  /** 通路自己的名字（「店门」）：它是路径，不是目的地。 */
  gateName: string;
  stageId: string;
  /** 那头叫什么：去过才有名字，没去过就是 null。 */
  name: string | null;
  /** 那头的舞台序号，用于提交 move。 */
  stageSeq: number;
  /** 展示文案：没去过时是未探明占位。 */
  displayLabel: string;
};

/**
 * 落点所在的那只卡槽：通路与它第一条通着的通道。
 * 只认通着的通道；一条通路挂多条时取第一条。
 */
export function passageUnder(
  point: StagePoint,
  gates: GameView["stage"]["gates"],
  layout: StageLayout,
): PassageHit | null {
  const halfWidth = STAGE_CARD_SIZE.width / 2 + DROP_SLOP;
  const halfHeight = STAGE_CARD_SIZE.height / 2 + DROP_SLOP;
  for (const gate of gates) {
    const way = gate.passages.find((passage) => passage.passage === "open");
    const at = layout.gateSlots.get(gate.key);
    if (way === undefined || at === undefined) {
      continue;
    }
    if (Math.abs(point.x - at.x) <= halfWidth && Math.abs(point.y - at.y) <= halfHeight) {
      return {
        gateKey: gate.key,
        gateName: gate.name,
        stageId: way.stageId,
        name: way.name,
        stageSeq: way.stageSeq,
        displayLabel: way.displayLabel,
      };
    }
  }
  return null;
}

/** 屏幕点 → 世界坐标：世界原点在画布中心，再减平移量。画布框由调用方量。 */
export function worldPointAt(
  frame: { left: number; top: number; width: number; height: number },
  pan: StagePoint,
  point: StagePoint,
): StagePoint {
  return {
    x: point.x - (frame.left + frame.width / 2) - pan.x,
    y: point.y - (frame.top + frame.height / 2) - pan.y,
  };
}

/** 嵌入点就是默认槽中心。 */
export function passageSlotAt(layout: StageLayout, gateKey: string): StagePoint {
  const slot = layout.gateSlots.get(gateKey);
  if (slot === undefined) {
    return { x: 0, y: 0 };
  }
  return { x: slot.x, y: slot.y };
}

/** 一块板排 `cards` 个卡位时的宽度，右沿恒含盖牌伸出的一块。 */
function boardWidth(cards: number, reserve: boolean): number {
  return (
    ZONE_BOARD_PAD * 2 +
    cards * STAGE_CARD_SIZE.width +
    (cards - 1) * ZONE_SLOT_GAP +
    (reserve ? COVER_RIGHT : 0)
  );
}

/** 一块板排卡位时的高度，有可盖牌的道具格时底下恒含盖牌伸出的一块。 */
function boardHeight(reserve: boolean): number {
  return ZONE_BOARD_PAD * 2 + STAGE_CARD_SIZE.height + (reserve ? ZONE_COVER_BOTTOM : 0);
}

/**
 * 区域板的宽度：道具卡位单行排开，件数越多越宽，空板按一个空卡位算。
 * 有道具时右沿恒含盖牌伸出的一块，盖牌出现不改板宽。
 */
export function zoneBoardWidth(count: number): number {
  return boardWidth(Math.max(1, count), count > 0);
}

/** 区域板的高度：一张卡位加内距，有道具时底下恒含盖牌伸出的一块。 */
export function zoneBoardHeight(count: number): number {
  return boardHeight(count > 0);
}

/** 一个区域的整组宽度：板宽。 */
export function zoneGroupWidth(count: number): number {
  return zoneBoardWidth(count);
}

/** 一个区域的整组高度：板 + 缝 + 板上方的名字便签。 */
export function zoneGroupHeight(count: number): number {
  return zoneBoardHeight(count) + ZONE_TITLE_GAP + ZONE_TITLE_HEIGHT;
}

/**
 * 通路板：默认槽恒占一格，其余道具卡位排在后面。
 * 与区域板同一套尺寸逻辑；预留恒在（会承载道具卡与拾取盖牌）。
 */
export function gateBoardWidth(itemCount: number): number {
  return boardWidth(1 + Math.max(0, itemCount), true);
}

export function gateBoardHeight(_itemCount: number): number {
  return boardHeight(true);
}

export function gateGroupWidth(itemCount: number): number {
  return gateBoardWidth(itemCount);
}

export function gateGroupHeight(itemCount: number): number {
  return gateBoardHeight(itemCount) + ZONE_TITLE_GAP + ZONE_TITLE_HEIGHT;
}

/** 默认槽中心相对整组中心的偏移：板在便签下方，槽在板内左上第一格。 */
function gateSlotOffset(width: number, height: number): StagePoint {
  const boardTop = -height / 2 + ZONE_TITLE_HEIGHT + ZONE_TITLE_GAP;
  return {
    x: -width / 2 + ZONE_BOARD_PAD + STAGE_CARD_SIZE.width / 2,
    y: boardTop + ZONE_BOARD_PAD + STAGE_CARD_SIZE.height / 2,
  };
}

/** 一行里第几个：整体居中于原点。 */
function spread(count: number, index: number, gap: number): number {
  return (index - (count - 1) / 2) * gap;
}

/** 画布上内容占的那块地：中心与尺寸，世界坐标。 */
export type StageBounds = { x: number; y: number; width: number; height: number };

/** 内容与画布边缘之间留的缝。 */
const FIT_INSET = 24;

/**
 * 「装下这一刻」的平移量：装得下就不挪（胶囊留在桌心），一边顶出去才推回来，
 * 比画布还大就整体居中。不缩放；量不到视口（首帧、测试环境）时不动。
 */
export function fitPan(
  bounds: StageBounds,
  viewport: { width: number; height: number },
): StagePoint {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: fitAxis(bounds.x, bounds.width, viewport.width),
    y: fitAxis(bounds.y, bounds.height, viewport.height),
  };
}

/**
 * 一条轴上的平移量：`center`/`size` 是内容在这条轴上的中心与长度，`room` 是画布这一边。
 * 0 落在「内容整块都在画布内」的区间里就取 0，否则取最近的那个边界；区间为空就居中。
 */
function fitAxis(center: number, size: number, room: number): number {
  const half = room / 2 - FIT_INSET;
  const lower = -half - (center - size / 2);
  const upper = half - (center + size / 2);
  if (lower > upper) {
    return Math.round(-center);
  }
  return Math.round(Math.min(upper, Math.max(lower, 0)));
}

export function layoutStage(stage: GameView["stage"]): StageLayout {
  const { points: gates, slots: gateSlots, left, right } = placeSlots(stage.gates);
  // 两侧的列贴空地的外沿；通路板比空地还宽时再让出一条缝。
  const columnRight = Math.round(Math.min(-CLEAR_X, left - SIDE_GAP));
  const columnLeft = Math.round(Math.max(CLEAR_X, right + SIDE_GAP));

  const zones = placeZones(stage.zones, columnRight);

  const actors = new Map<string, StagePoint>();
  const actorX = Math.round(columnLeft + STAGE_CARD_SIZE.width / 2);
  stage.actors.forEach((actor, index) => {
    actors.set(actor.actorId, {
      x: actorX,
      y: spread(stage.actors.length, index, ACTOR_GAP),
    });
  });

  return { scene: { x: 0, y: 0 }, zones, gates, gateSlots, actors };
}

/**
 * 通路板：按序号交替分到桌心上下两带，各带里横排、整体居中；
 * 同一带里挤不下时收紧板间缝（板不缩）。连同左右沿一起交回——两侧的列要贴着它站。
 */
function placeSlots(gates: GameView["stage"]["gates"]): {
  points: Map<string, StagePoint>;
  slots: Map<string, StagePoint>;
  left: number;
  right: number;
} {
  const points = new Map<string, StagePoint>();
  const slots = new Map<string, StagePoint>();
  if (gates.length === 0) {
    return { points, slots, left: -CLEAR_X, right: CLEAR_X };
  }

  const entries = gates.map((gate, index) => {
    const itemCount = gate.items.filter((item) => item.kind !== "scenery").length;
    const width = gateGroupWidth(itemCount);
    const height = gateGroupHeight(itemCount);
    return { gate, width, height, band: index % 2 === 0 ? -1 : 1 };
  });

  const inner = CAPSULE_SIZE.height / 2 + PASSAGE_GAP;
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;

  for (const side of [-1, 1] as const) {
    const band = entries.filter((entry) => entry.band === side);
    if (band.length === 0) {
      continue;
    }
    const widths = band.reduce((sum, entry) => sum + entry.width, 0);
    const gap =
      band.length > 1
        ? Math.min(PASSAGE_BOARD_GAP, Math.max(0, (PASSAGE_BAND - widths) / (band.length - 1)))
        : 0;
    const total = widths + gap * (band.length - 1);
    let cursor = -total / 2;
    for (const entry of band) {
      const x = cursor + entry.width / 2;
      const y = side * (inner + entry.height / 2);
      const offset = gateSlotOffset(entry.width, entry.height);
      const round = (value: number) => Math.round(value);
      points.set(entry.gate.key, { x: round(x), y: round(y) });
      slots.set(entry.gate.key, { x: round(x + offset.x), y: round(y + offset.y) });
      left = Math.min(left, x - entry.width / 2);
      right = Math.max(right, x + entry.width / 2);
      cursor += entry.width + gap;
    }
  }

  return { points, slots, left, right };
}

/** 屋里的区域：左侧一列，右沿停在 `columnRight`；按最宽的一组往左让，组中心 x 相同，往下排。 */
function placeZones(
  zones: GameView["stage"]["zones"],
  columnRight: number,
): Map<string, StagePoint> {
  const points = new Map<string, StagePoint>();
  const room = zones;

  const groups = room.map((zone) => {
    const itemCount = zone.items.filter((item) => item.kind !== "scenery").length;
    return {
      zone,
      width: zoneGroupWidth(itemCount),
      height: zoneGroupHeight(itemCount),
    };
  });
  const maxWidth = Math.max(0, ...groups.map((group) => group.width));
  // 整列的右沿固定：板再宽也只把这一列往左推，右沿停在 `columnRight`。
  const groupX = columnRight - maxWidth / 2;
  const total =
    groups.reduce((sum, group) => sum + group.height, 0) +
    ROOM_GAP * Math.max(0, groups.length - 1);
  let top = ROOM_Y - total / 2;
  for (const group of groups) {
    points.set(group.zone.key, { x: groupX, y: top + group.height / 2 });
    top += group.height + ROOM_GAP;
  }

  return points;
}

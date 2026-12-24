import type { GameView } from "../../../features/games/useGameView";

/**
 * 舞台画布上的坐标：确定性纯函数，同一份投影永远摆出同一张画布。
 *
 * 世界原点在画布中心：舞台胶囊钉在桌心，卡槽钉在它上方一条带里，屋里的锚点与在场角色
 * 分列两侧、贴着这两块柱子的外沿——三者的位置互不相邻，所以永远不叠。
 * 坐标不进契约、也不存状态：换一份投影才重排（拖动只改视口）。
 *
 * 这是**初始**排布：角色卡可以被玩家拖到别处，那份覆盖活在页面里（`useStageLayout`），
 * 不回来改这里——所以同一份投影永远还是摆出同一张画布。
 */
export type StagePoint = { x: number; y: number };

export type StageLayout = {
  scene: StagePoint;
  anchors: Map<string, StagePoint>;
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
 * 列内相邻两个点的间距：屋里的锚点与角色卡同尺寸，所以两列读同一个数。
 *
 * 间距按卡片的**最大**宽度算：窗口窄时卡变小，缝变宽一点，但两列永远不会叠在一起。
 * 取整只是为了让排布坐标读起来干净（半像素不影响什么）。
 */

/** 画布上一张卡的世界尺寸：角色卡、卡槽与屉里的道具卡同比例同档缩放，命中判定也读这两个数。 */
export const STAGE_CARD_SIZE = {
  width: CARD_MAX_W * STAGE_CARD_SCALE,
  height: CARD_MAX_W * STAGE_CARD_SCALE * CARD_RATIO,
} as const;

const ACTOR_GAP = Math.round(STAGE_CARD_SIZE.height + CARD_GAP);

/**
 * 屋里的锚点：舞台左侧一列卡，有道具的卡右侧挂屉，上下排列。
 *
 * 整列的右沿固定：哪只屉变宽，整列就往左让；右沿停在卡槽列左侧，屉再宽也不压到卡槽。
 */
const ROOM_Y = 0;
/** 舞台胶囊的占位框：实际宽度随名字与人数变，这里按 CSS 的 `max-width: 240px` 留。 */
export const CAPSULE_SIZE = { width: 240, height: 48 } as const;
/**
 * 桌心那一圈空地：胶囊的框往外再让这么宽，别的东西都从圈外开始。
 * 横向纵向各让一份——卡槽带往上、两侧的列往外，都按它推。
 */
export const CAPSULE_RADIUS = 120;
/** 那一圈空地的外沿：横向与纵向。 */
const CLEAR_X = CAPSULE_SIZE.width / 2 + CAPSULE_RADIUS;
const CLEAR_Y = CAPSULE_SIZE.height / 2 + CAPSULE_RADIUS;
/** 两侧的列与卡槽带之间的缝（卡槽带比空地还宽时才用得上）。 */
const SIDE_GAP = 40;
/** 卡槽外面那一圈槽沿（CSS 的 `--recess-rim`）。 */
const PASSAGE_RIM = 6;
/** 上下两组之间。 */
const ROOM_GAP = 24;
/** 卡与屉之间：还要站一只把儿（`styles/stage.css` 的 `.anchor-pull`）。 */
const CARD_TRAY_GAP = 56;
/** 屉的内边距与道具卡之间的缝。 */
const TRAY_PAD = 12;
const TRAY_GAP = 12;
/**
 * 盖牌预留：与 CSS 的 `--cover-dx` / `--cover-dy` / `--cover-slack` 同一组数，屉的盒子要含它。
 * 对话草稿压在卡上的偏移用同一组（见 `StageCanvas` 的 `pileStyle`）。
 */
export const COVER_DX = 0.2;
export const COVER_DY = 0.5;
const COVER_SLACK = 0.1;
const COVER_RIGHT = (COVER_DX + COVER_SLACK) * STAGE_CARD_SIZE.width;
const COVER_BOTTOM = (COVER_DY + COVER_SLACK) * STAGE_CARD_SIZE.width;
/** 卡槽排在胶囊上方，槽口与角色卡同尺寸，不与屋里的交互点混排。 */
const PASSAGE_Y = -(CLEAR_Y + STAGE_CARD_SIZE.height / 2 + PASSAGE_RIM);
/** 一排卡槽最宽多少；更多时挤紧，槽口不缩。 */
const PASSAGE_BAND = 420;

/** 落点离槽心多远算进槽。 */
const DROP_SLOP = 14;

/** 落点所在的那只卡槽：够攒一个「走」的计划（锚点本身与它第一条通着的那条通道）。 */
export type PassageHit = {
  anchorKey: string;
  /** 卡槽自己的名字（「店门」）：它是路径，不是目的地。 */
  anchorName: string;
  stageId: string;
  /** 那头叫什么：去过才有名字，没去过就是 null。 */
  name: string | null;
  /** 那头的舞台序号，用于提交 move。 */
  stageSeq: number;
  /** 展示文案：没去过时是未探明占位。 */
  displayLabel: string;
};

/** 攒下的那一趟：形状的出处是草稿的 `DraftMove`（画布只读它）。 */
export type { DraftMove as PlannedMove } from "../../../features/turns/turnDraft";

/**
 * 落点所在的那只卡槽：锚点与它第一条通着的通道。
 * 只认通着的通道；一个锚点挂多条时取第一条。
 */
export function passageUnder(
  point: StagePoint,
  anchors: GameView["stage"]["anchors"],
  layout: StageLayout,
): PassageHit | null {
  const halfWidth = STAGE_CARD_SIZE.width / 2 + DROP_SLOP;
  const halfHeight = STAGE_CARD_SIZE.height / 2 + DROP_SLOP;
  for (const anchor of anchors) {
    const way = anchor.passages.find((passage) => passage.passage === "open");
    const at = layout.anchors.get(anchor.key);
    if (way === undefined || at === undefined) {
      continue;
    }
    if (Math.abs(point.x - at.x) <= halfWidth && Math.abs(point.y - at.y) <= halfHeight) {
      return {
        anchorKey: anchor.key,
        anchorName: anchor.name,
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

/** 嵌入点就是槽心。 */
export function passageSlotAt(layout: StageLayout, anchorKey: string): StagePoint {
  const slot = layout.anchors.get(anchorKey);
  if (slot === undefined) {
    return { x: 0, y: 0 };
  }
  return { x: slot.x, y: slot.y };
}

/** 屉的预留宽度：道具单行排开不换行；空锚点没有屉。右沿含盖牌伸出来的那一块。 */
export function anchorTrayWidth(count: number): number {
  if (count === 0) {
    return 0;
  }
  return count * STAGE_CARD_SIZE.width + (count - 1) * TRAY_GAP + TRAY_PAD * 2 + COVER_RIGHT;
}

/** 屉的预留高度：一张道具卡加内边距，底下含盖牌伸出来的那一块。 */
function anchorTrayHeight(count: number): number {
  return count === 0 ? 0 : STAGE_CARD_SIZE.height + TRAY_PAD * 2 + COVER_BOTTOM;
}

/** 一只锚点的整组宽度：锚点卡 + （有道具时）卡与屉的缝 + 屉。 */
export function anchorGroupWidth(count: number): number {
  return STAGE_CARD_SIZE.width + (count === 0 ? 0 : CARD_TRAY_GAP + anchorTrayWidth(count));
}

/** 一只锚点的整组高度：交互点卡与道具卡同尺寸，有屉时取两者较大的一个。 */
export function anchorGroupHeight(count: number): number {
  return Math.max(STAGE_CARD_SIZE.height, anchorTrayHeight(count));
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
  const { points: slots, left, right } = placeSlots(stage.anchors);
  // 两侧的列贴空地的外沿；卡槽带比空地还宽时再让出一条缝。
  const columnRight = Math.round(Math.min(-CLEAR_X, left - SIDE_GAP));
  const columnLeft = Math.round(Math.max(CLEAR_X, right + SIDE_GAP));

  const anchors = placeAnchors(stage.anchors, columnRight);
  for (const [key, point] of slots) {
    anchors.set(key, point);
  }

  const actors = new Map<string, StagePoint>();
  const actorX = Math.round(columnLeft + STAGE_CARD_SIZE.width / 2);
  stage.actors.forEach((actor, index) => {
    actors.set(actor.actorId, {
      x: actorX,
      y: spread(stage.actors.length, index, ACTOR_GAP),
    });
  });

  return { scene: { x: 0, y: 0 }, anchors, actors };
}

/**
 * 卡槽：胶囊上方一条带里横铺、整体居中；个数多了在 `PASSAGE_BAND` 内挤紧（槽口不缩）。
 * 连同这条带的左右沿一起交回——两侧的列要贴着它站。
 */
function placeSlots(anchors: GameView["stage"]["anchors"]): {
  points: Map<string, StagePoint>;
  left: number;
  right: number;
} {
  const points = new Map<string, StagePoint>();
  const slots = anchors.filter((anchor) => anchor.passages.length > 0);
  const step = slots.length > 1 ? Math.min(ACTOR_GAP, PASSAGE_BAND / (slots.length - 1)) : 0;
  slots.forEach((anchor, index) => {
    points.set(anchor.key, { x: spread(slots.length, index, step), y: PASSAGE_Y });
  });
  if (slots.length === 0) {
    // 一个卡槽都没有：这条带不存在。
    return { points, left: -CLEAR_X, right: CLEAR_X };
  }
  const centers = [...points.values()].map((point) => point.x);
  return {
    points,
    left: Math.min(...centers) - STAGE_CARD_SIZE.width / 2,
    right: Math.max(...centers) + STAGE_CARD_SIZE.width / 2,
  };
}

/** 屋里的交互点：左侧一列，右沿停在 `columnRight`；按最宽的一组往左让，卡 x 相同，往下排。 */
function placeAnchors(
  anchors: GameView["stage"]["anchors"],
  columnRight: number,
): Map<string, StagePoint> {
  const points = new Map<string, StagePoint>();
  const room = anchors.filter((anchor) => anchor.passages.length === 0);

  const groups = room.map((anchor) => ({
    anchor,
    width: anchorGroupWidth(anchor.items.length),
    height: anchorGroupHeight(anchor.items.length),
  }));
  const maxWidth = Math.max(0, ...groups.map((group) => group.width));
  const cardX = columnRight - maxWidth + STAGE_CARD_SIZE.width / 2;
  const total =
    groups.reduce((sum, group) => sum + group.height, 0) +
    ROOM_GAP * Math.max(0, groups.length - 1);
  let top = ROOM_Y - total / 2;
  for (const group of groups) {
    // 组的上沿就是卡的上沿（屉挂在卡的这一头），所以点位是上沿往下半张卡。
    points.set(group.anchor.key, { x: cardX, y: top + STAGE_CARD_SIZE.height / 2 });
    top += group.height + ROOM_GAP;
  }

  return points;
}

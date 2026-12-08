import type { GameView } from "../../../features/games/useGameView";

/**
 * 舞台画布上的坐标：确定性纯函数，同一份投影永远摆出同一张画布。
 *
 * 世界原点就是画布中心，像一张牌桌：舞台落在桌心，屋里的锚点卡排在舞台左侧，
 * 有道具的卡右侧挂一只屉；在场角色排成右边一列，带通道的卡槽摆在桌沿（上方一排）。
 * 坐标不进契约、也不存状态——换一份投影才重排；
 * 拖动只改视口，不动这些点。人再多也只是这一列更长：画布本来就能拖，
 * 想换成别的排法（比如按站位散开）只改这里，画布不用跟着动。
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

/** 角色那一列离原点多远：舞台块宽 460，右侧留出一条缝。 */
const ACTOR_X = 340;
/** 手牌卡的最大宽（`--hand-card-w` 的上限）与 7:10 的卡片比例：画布角色卡按它们推高。 */
const CARD_MAX_W = 152;
const CARD_ASPECT = 10 / 7;
/**
 * 画布上的角色卡相对手牌缩一档，与 CSS 的 `--stage-card-scale` 同一个数。
 *
 * 卡内的一切由 CSS 按这个比例缩；这里只用它算列间距，别在别处再抄一遍卡片尺寸。
 */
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
  height: CARD_MAX_W * STAGE_CARD_SCALE * CARD_ASPECT,
} as const;

const ACTOR_GAP = Math.round(STAGE_CARD_SIZE.height + CARD_GAP);

/**
 * 屋里的锚点：舞台左侧一列卡，有道具的卡右侧挂屉，上下排列。
 *
 * 整列的右沿固定：哪只屉变宽，整列就往左让；右沿停在卡槽列左侧，屉再宽也不压到卡槽。
 */
const ROOM_Y = 0;
/** 没有卡槽时这一列的默认右沿。 */
const ROOM_RIGHT = -100;
/** 屋里的屉与卡槽列之间留的缝。 */
const PASSAGE_CLEARANCE = 16;
/** 上下两组之间。 */
const ROOM_GAP = 24;
/** 卡与屉之间。 */
const CARD_TRAY_GAP = 12;
/** 屉的内边距与道具卡之间的缝。 */
const TRAY_PAD = 12;
const TRAY_GAP = 12;
/** 卡槽排在桌沿上方，槽口与角色卡同尺寸，不与屋里的交互点混排。 */
const PASSAGE_Y = -220;
/** 一排卡槽最宽多少；更多时挤紧，槽口不缩。 */
const PASSAGE_BAND = 420;

/** 落点离槽心多远算进槽。 */
const DROP_SLOP = 14;

/** 落点所在的那只卡槽：够攒一个「走」的计划（锚点本身与它第一条通着的那条通道）。 */
export type PassageHit = {
  anchorKey: string;
  /** 卡槽自己的标签（「店门」）：它是路径，不是目的地。 */
  label: string;
  stageId: string;
  /** 那头叫什么：去过才有名字，没去过就是 null。 */
  name: string | null;
  /** 那头的编号（`#6`）：没有名字时，说的就是它。 */
  ref: string;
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
        label: anchor.label,
        stageId: way.stageId,
        name: way.name,
        ref: way.ref,
      };
    }
  }
  return null;
}

/** 嵌入点就是槽心。 */
export function passageSlotAt(layout: StageLayout, anchorKey: string): StagePoint {
  const slot = layout.anchors.get(anchorKey);
  if (slot === undefined) {
    return { x: 0, y: 0 };
  }
  return { x: slot.x, y: slot.y };
}

/** 屉的预留宽度：道具单行排开，不换行；空锚点没有屉。 */
export function anchorTrayWidth(count: number): number {
  if (count === 0) {
    return 0;
  }
  return count * STAGE_CARD_SIZE.width + (count - 1) * TRAY_GAP + TRAY_PAD * 2;
}

/** 一只锚点的整组宽度：锚点卡 + （有道具时）卡与屉的缝 + 屉。 */
export function anchorGroupWidth(count: number): number {
  return STAGE_CARD_SIZE.width + (count === 0 ? 0 : CARD_TRAY_GAP + anchorTrayWidth(count));
}

/** 一只锚点的整组高度：有屉时以屉高为准，锚点卡在屉里垂直居中。 */
export function anchorGroupHeight(count: number): number {
  return count === 0 ? STAGE_CARD_SIZE.height : STAGE_CARD_SIZE.height + TRAY_PAD * 2;
}

/** 一行里第几个：整体居中于原点。 */
function spread(count: number, index: number, gap: number): number {
  return (index - (count - 1) / 2) * gap;
}

export function layoutStage(stage: GameView["stage"]): StageLayout {
  const anchors = placeAnchors(stage.anchors);

  const actors = new Map<string, StagePoint>();
  stage.actors.forEach((actor, index) => {
    actors.set(actor.actorId, {
      x: ACTOR_X,
      y: spread(stage.actors.length, index, ACTOR_GAP),
    });
  });

  return { scene: { x: 0, y: 0 }, anchors, actors };
}

/**
 * 锚点分两处站：屋里的在舞台左侧一列，卡槽在桌沿上方。
 * 屋里的整列右沿停在卡槽列左侧，按最宽的一组往左让位；锚点卡 x 相同，往下排。
 */
function placeAnchors(anchors: GameView["stage"]["anchors"]): Map<string, StagePoint> {
  const points = new Map<string, StagePoint>();
  const room = anchors.filter((anchor) => anchor.passages.length === 0);
  const passageAnchors = anchors.filter((anchor) => anchor.passages.length > 0);

  // 卡槽先落位：屋里的列要知道卡槽列从哪儿开始，才能把屉停在它左边。
  // 个数少时按角色卡间距，多了在 PASSAGE_BAND 内挤紧。
  const step =
    passageAnchors.length > 1 ? Math.min(ACTOR_GAP, PASSAGE_BAND / (passageAnchors.length - 1)) : 0;
  passageAnchors.forEach((anchor, index) => {
    points.set(anchor.key, {
      x: spread(passageAnchors.length, index, step),
      y: PASSAGE_Y,
    });
  });
  const slotLefts = passageAnchors.map(
    (anchor) => (points.get(anchor.key)?.x ?? 0) - STAGE_CARD_SIZE.width / 2,
  );
  const columnRight =
    slotLefts.length === 0 ? ROOM_RIGHT : Math.min(...slotLefts) - PASSAGE_CLEARANCE;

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
    points.set(group.anchor.key, { x: cardX, y: top + group.height / 2 });
    top += group.height + ROOM_GAP;
  }

  return points;
}

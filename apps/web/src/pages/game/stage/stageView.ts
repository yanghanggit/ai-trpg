import type { GameView } from "../../../features/games/useGameView";

/**
 * 舞台画布上的坐标：确定性纯函数，同一份投影永远摆出同一张画布。
 *
 * 世界原点就是画布中心，像一张牌桌：舞台落在桌心，屋里的锚点排在桌心下方靠左一排，
 * 在场角色排成右边一列，带通道的卡槽摆在桌沿（上方一排）。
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

/** 画布上一张卡的世界尺寸：角色卡与交互点卡同比例同档缩放，命中判定也读这两个数。 */
export const STAGE_CARD_SIZE = {
  width: CARD_MAX_W * STAGE_CARD_SCALE,
  height: CARD_MAX_W * STAGE_CARD_SCALE * CARD_ASPECT,
} as const;

const ACTOR_GAP = Math.round(STAGE_CARD_SIZE.height + CARD_GAP);

/**
 * 屋里的交互点：桌心往左一排，与舞台同一条水平线，以 -330 为中心向两边铺。
 *
 * 横着排而不是竖成一列——竖排时两张卡之间要留出一整张卡加一条缝的空当，
 * 一屏只放得下三四件就拖不动了；牌桌本来就能拖，横向铺开更省纵向。
 * 与舞台同排也不打架：这一排的右端（三件以内）还够不着舞台那一块。
 * 往下一格就贴到手牌那条带了——压出来的那一条在窄屏上会被手牌盖住。
 */
const ROOM_X = -330;
const ROOM_Y = 0;
/**
 * 横排的间距按卡**宽**算（竖列那两条按高算），再让开两倍缝：
 * 压在卡上的那一条是往右偏的，只留一条缝的话，看起来就像两张牌粘在一起。
 */
const ROOM_GAP = Math.round(STAGE_CARD_SIZE.width + CARD_GAP * 4);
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

/** 道具卡压在交互点卡上时错开的距离：露出「交互点」与名字两行。 */
const ANCHOR_PEEK = 76;

/** 再往右错开这么一点：底下那张卡的左沿露一条边，才看得出是两张牌。 */
const ANCHOR_LEAN = 7;

/**
 * 锚点上有东西时，写着那件东西的牌压在哪。
 *
 * 等宽同位，只往下错开一条、往右让一点——
 * 底下那张露出的正是「交互点 / 炉膛」，压住的那张写「贵重品 / 火钳 等 2 件」这样的总览。
 */
export function anchorItemAt(layout: StageLayout, anchorKey: string): StagePoint {
  const card = layout.anchors.get(anchorKey);
  if (card === undefined) {
    return { x: 0, y: 0 };
  }
  return { x: card.x + ANCHOR_LEAN, y: card.y + ANCHOR_PEEK };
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
 * 锚点分两处站：屋里的那排卡在桌心下方靠左，卡槽在桌沿上方。
 *
 * 按种类分开排，两处各自都是一个等距的排——不混排，就不必按高度算缝。
 */
function placeAnchors(anchors: GameView["stage"]["anchors"]): Map<string, StagePoint> {
  const points = new Map<string, StagePoint>();
  const room = anchors.filter((anchor) => anchor.passages.length === 0);
  const passageAnchors = anchors.filter((anchor) => anchor.passages.length > 0);

  room.forEach((anchor, index) => {
    points.set(anchor.key, { x: ROOM_X + spread(room.length, index, ROOM_GAP), y: ROOM_Y });
  });

  // 个数少时按角色卡间距，多了在 PASSAGE_BAND 内挤紧。
  const step =
    passageAnchors.length > 1 ? Math.min(ACTOR_GAP, PASSAGE_BAND / (passageAnchors.length - 1)) : 0;
  passageAnchors.forEach((anchor, index) => {
    points.set(anchor.key, {
      x: spread(passageAnchors.length, index, step),
      y: PASSAGE_Y,
    });
  });

  return points;
}

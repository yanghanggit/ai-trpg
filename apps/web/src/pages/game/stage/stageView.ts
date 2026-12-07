import type { GameView } from "../../../features/games/useGameView";

/**
 * 舞台画布上的坐标：确定性纯函数，同一份投影永远摆出同一张画布。
 *
 * 世界原点就是画布中心：舞台（名字 + 环境）落在原点，锚点排成左边一列，
 * 在场角色排成右边一列。坐标不进契约、也不存状态——换一份投影才重排；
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

/** 两列离原点的横向距离：舞台块宽 460，两侧各留出一条缝。 */
const ANCHOR_X = -330;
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
 * 列内相邻两个点的间距：锚点胶囊高 38、角色卡高 = 最大宽 × 比例 × 7:10，各留一条缝。
 *
 * 间距按卡片的**最大**宽度算：窗口窄时卡变小，缝变宽一点，但两列永远不会叠在一起。
 * 取整只是为了让排布坐标读起来干净（半像素不影响什么）。
 */
const ANCHOR_GAP = 104;
const ACTOR_GAP = Math.round(CARD_MAX_W * STAGE_CARD_SCALE * CARD_ASPECT + CARD_GAP);

/** 一行里第几个：整体居中于原点。 */
function spread(count: number, index: number, gap: number): number {
  return (index - (count - 1) / 2) * gap;
}

export function layoutStage(stage: GameView["stage"]): StageLayout {
  const anchors = new Map<string, StagePoint>();
  stage.anchors.forEach((anchor, index) => {
    anchors.set(anchor.key, {
      x: ANCHOR_X,
      y: spread(stage.anchors.length, index, ANCHOR_GAP),
    });
  });

  const actors = new Map<string, StagePoint>();
  stage.actors.forEach((actor, index) => {
    actors.set(actor.actorId, {
      x: ACTOR_X,
      y: spread(stage.actors.length, index, ACTOR_GAP),
    });
  });

  return { scene: { x: 0, y: 0 }, anchors, actors };
}

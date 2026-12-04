import { useMemo } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { SelfCardFace, type WornSlot, wornSummary } from "../deck/SelfCard";
import { OTHER_ACTOR_KIND, type StageActor } from "../OtherActorDetail";
import { useCanvasPan } from "../useCanvasPan";
import { layoutStage, type StagePoint } from "./stageView";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 当前舞台的画布：画的是这一间屋子，不是已知地图。
 *
 * 画布上只有此刻在场的东西：舞台本身（一颗珠子，点开是舞台浮窗：环境全文与出口）、
 * 舞台上可以摸的锚点、以及在场所有人的卡。卡只有一种写法——类别 + 名字；自己的那张
 * 底下多三个槽的图标（穿着就亮）。点自己的卡进角色详情（换装在里面），点旁人的卡进人物浮窗。
 *
 * 环境描写不铺在这里：它是给画布背板（将来的舞台图）准备的文本，折在舞台那颗珠子里。
 *
 * 「去哪儿」也不在这张画布上：地图是菜单里的一个入口。两张画布都能拖，坐标由
 * `layoutStage` 给出，画布比屏幕大就裁掉——想铺得更开只改那一个纯函数。
 */
export default function StageCanvas({
  view,
  worn,
  onOpenStage,
  onOpenAnchor,
  onOpenSelf,
  onOpenActor,
}: {
  view: GameView;
  /** 自己身上那三格此刻穿着什么：主角卡的图标读它（含未提交的换装）。 */
  worn: readonly WornSlot[];
  onOpenStage: () => void;
  onOpenAnchor: (anchor: Anchor) => void;
  onOpenSelf: () => void;
  onOpenActor: (actor: StageActor) => void;
}) {
  const { stage, viewer } = view;
  const layout = useMemo(() => layoutStage(stage), [stage]);
  const others = stage.actors.filter((actor) => !actor.self);
  const canvas = useCanvasPan();

  return (
    <section
      className={canvas.dragging ? "stage-canvas stage-canvas--dragging" : "stage-canvas"}
      aria-label="当前舞台"
      onPointerDown={canvas.startDrag}
      onPointerMove={canvas.moveDrag}
      onPointerUp={canvas.endDrag}
      onPointerCancel={canvas.endDrag}
      onLostPointerCapture={canvas.endDrag}
    >
      <div
        className="stage-canvas__world"
        style={{ transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px)` }}
      >
        {/* 舞台本身：只有名字。环境全文与出口在点开的浮窗里。 */}
        <button
          type="button"
          className="stage-anchor stage-anchor--scene"
          style={placeOf(layout.scene)}
          aria-label={`舞台 ${stage.name}`}
          onClick={onOpenStage}
        >
          <span className="stage-anchor__mark" aria-hidden="true" />
          <span className="stage-anchor__label">{stage.name}</span>
        </button>

        {stage.anchors.map((anchor) => (
          <button
            key={anchor.key}
            type="button"
            className="stage-anchor"
            style={placeOf(layout.anchors.get(anchor.key))}
            onClick={() => onOpenAnchor(anchor)}
          >
            <span className="stage-anchor__mark" aria-hidden="true" />
            <span className="stage-anchor__label">{anchor.label}</span>
            {anchor.items.length === 0 ? null : (
              <span className="stage-anchor__count">上面 {anchor.items.length} 件</span>
            )}
          </button>
        ))}

        {/* 自己：卡面与旁人同款，底下多三个槽的图标。 */}
        <button
          type="button"
          className="card card--self actor-card actor-card--self"
          style={placeOf(layout.actors.get(viewer.actorId))}
          aria-label={`主角 ${viewer.name}（${wornSummary(worn)}）`}
          data-actor-id={viewer.actorId}
          onClick={onOpenSelf}
        >
          <SelfCardFace name={viewer.name} worn={worn} />
        </button>

        {others.map((actor) => (
          <button
            key={actor.actorId}
            type="button"
            className={`card actor-card${actor.alive ? "" : " card--faded"}`}
            style={placeOf(layout.actors.get(actor.actorId))}
            aria-label={`${OTHER_ACTOR_KIND} ${actor.name}`}
            data-actor-id={actor.actorId}
            onClick={() => onOpenActor(actor)}
          >
            <span className="card__kind">{OTHER_ACTOR_KIND}</span>
            <span className="card__title">{actor.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** 世界坐标 → 画布坐标：元素自己的中心落在那个点上（见 CSS 的 translate(-50%,-50%)）。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}

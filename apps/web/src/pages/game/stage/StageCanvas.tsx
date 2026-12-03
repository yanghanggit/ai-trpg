import { useMemo } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { SelfCardFace } from "../deck/SelfCard";
import { useCanvasPan } from "../useCanvasPan";
import { layoutStage, type StagePoint } from "./stageView";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 当前舞台的画布：画的是这一间屋子，不是已知地图。
 *
 * 画布上只有此刻在场的东西：舞台（名字 + 环境摘要，点开是舞台浮窗：全文与出口）、
 * 舞台上可以摸的锚点，以及在场所有人的卡。自己那张卡点开角色详情——换装、卸下
 * 都在那里；旁人只有看，没有可点的入口。
 *
 * 「去哪儿」不在这张画布上：地图是菜单里的一个入口。两张画布都能拖，坐标由
 * `layoutStage` 给出，画布比屏幕大就裁掉——想铺得更开只改那一个纯函数。
 */
export default function StageCanvas({
  view,
  wearCount,
  onOpenStage,
  onOpenAnchor,
  onOpenSelf,
}: {
  view: GameView;
  /** 自己身上的穿戴件数：舞台画布上那张主角卡要显示它。 */
  wearCount: number;
  onOpenStage: () => void;
  onOpenAnchor: (anchor: Anchor) => void;
  onOpenSelf: () => void;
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
        <button
          type="button"
          className="stage-scene"
          style={placeOf(layout.scene)}
          aria-label={`舞台 ${stage.name}`}
          onClick={onOpenStage}
        >
          <span className="stage-scene__name">{stage.name}</span>
          <span className="stage-scene__env">{stage.environment}</span>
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

        {/* 自己：唯一能点开的卡——角色详情、换装、卸下都在那一层。 */}
        <button
          type="button"
          className="card card--self actor-card actor-card--self"
          style={placeOf(layout.actors.get(viewer.actorId))}
          aria-label={`主角 ${viewer.name}`}
          data-actor-id={viewer.actorId}
          onClick={onOpenSelf}
        >
          <SelfCardFace name={viewer.name} wearCount={wearCount} />
        </button>

        {others.map((actor) => (
          <div
            key={actor.actorId}
            className={`card actor-card${actor.alive ? "" : " card--faded"}`}
            style={placeOf(layout.actors.get(actor.actorId))}
            data-actor-id={actor.actorId}
          >
            <span className="card__kind">{actor.token}</span>
            <span className="card__title">{actor.name}</span>
            <span className="card__line card__line--clamp">{actor.appearance}</span>
          </div>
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

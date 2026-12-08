import { useDroppable } from "@dnd-kit/core";
import {
  type CSSProperties,
  Fragment,
  type PointerEvent as ReactPointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { GameView } from "../../../features/games/useGameView";
import { actorLabel, type StageActor } from "../actorLabel";
import { PlayerCardFace, type WornSlot, wornSummary } from "../deck/PlayerCard";
import { passageState, passageTarget } from "../passageWords";
import { type PanControl, useCanvasPan } from "../useCanvasPan";
import { PLAYER_CARD_DROP_ID, STAGE_SURFACE_DROP_ID } from "./dropIntent";
import {
  anchorItemAt,
  type DoorHit,
  doorUnder,
  layoutStage,
  type PlannedMove,
  type StagePoint,
  stackAt,
} from "./stageView";
import type { StageSlot } from "./useStageLayout";

type Anchor = GameView["stage"]["anchors"][number];

/** 越过这个距离才算拖动：阈值之内仍然是一次点击（点开浮窗）。 */
const DRAG_THRESHOLD = 6;

const DRAGGING_Z = 999;

/** 卡与画布边之间留的缝：贴边站住时不被画布的 `overflow: hidden` 切掉。 */
const EDGE_GAP = 8;

/** 一张卡压在另一张上时的倾角：压在门卡上的我与压在交互点卡上的一摞共用它。 */
const STACK_TILT = "2.8deg";

/** 夹边要用的量：按下的那一刻量一次就够，拖动期间画布不会跟着动。 */
type Limits = {
  left: number;
  top: number;
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
  panX: number;
  panY: number;
};

/** 拖动中的样子：拖着谁、落在哪、压在什么门上。 */
type LiveDrag = { actorId: string; point: StagePoint; door: DoorHit | null };

/** 一次拖动：哪个指针、拖谁、按下时指针与卡片各自在哪。 */
type DragSession = {
  pointerId: number;
  actorId: string;
  fromPointer: StagePoint;
  fromWorld: StagePoint;
  limits: Limits | null;
};

/**
 * 当前舞台的画布：舞台、交互点（与压在上面的道具）、门、在场的卡，位置由 `layoutStage` 给。
 *
 * 卡的位置只活在这次会话里（`useStageLayout`）；卡上按下不带动画布。它同时是手牌的两个
 * 落点：自己那张卡 = 穿上，整块画布 = 放弃。
 */
export default function StageCanvas({
  view,
  slots,
  pan,
  dropReady,
  onMoveActor,
  worn,
  moveAllowed,
  planned,
  onOpenStage,
  onOpenAnchor,
  onOpenItem,
  onOpenItems,
  onOpenPlayer,
  onOpenNpc,
}: {
  view: GameView;
  /** 每张卡此刻摆在哪（初始排布，或玩家挪过之后的排布）。 */
  slots: ReadonlyMap<string, StageSlot>;
  /** 视口的平移量：由页面拿着，看完世界地图回来还停在原处。 */
  pan: PanControl;
  /** 此刻拖着的这张手牌能不能落到自己身上。 */
  dropReady: boolean;
  /** 松手落位：`door` 是这一次盖住的那扇门（没盖住就是 null），攒计划由页面决定。 */
  onMoveActor: (actorId: string, point: StagePoint, door: DoorHit | null) => void;
  /** 自己身上那三格此刻穿着什么：主角卡的图标读它（含未提交的换装）。 */
  worn: readonly WornSlot[];
  onOpenStage: () => void;
  onOpenAnchor: (anchor: Anchor) => void;
  /** 锚点上那件东西本身：点的是牌，就开这件牌的详情，不绕到整处交互点。 */
  onOpenItem: (anchor: Anchor, item: Anchor["items"][number]) => void;
  /** 压着不止一张时：把这一摞摊开，底下那几张才看得见。 */
  onOpenItems: (anchor: Anchor) => void;
  /** 点开玩家那张卡：角色详情（换装在里面）。 */
  onOpenPlayer: () => void;
  /** 点开 NPC 的卡：他自己那一份面板（只到投影为止）。 */
  onOpenNpc: (actor: StageActor) => void;
  /** 拖自己的卡到门上能不能攒计划：轮到自己、这一身没欠外观、也没在提交。 */
  moveAllowed: boolean;
  /** 已经攒下的那一趟：它那张卡压在门上，门只露出上面一条。 */
  planned: PlannedMove | null;
}) {
  const { stage, viewer } = view;
  const layout = useMemo(() => layoutStage(stage), [stage]);
  const canvas = useCanvasPan(pan);
  const surface = useRef<HTMLElement>(null);
  /** 画布底面：手牌落在这里 = 放弃。 */
  const surfaceDrop = useDroppable({ id: STAGE_SURFACE_DROP_ID });
  /** 玩家那张卡：手牌落到这里 = 穿上。 */
  const playerDrop = useDroppable({ id: PLAYER_CARD_DROP_ID });
  /** 同一个 `<section>` 既给夹边量尺寸，也是落点。 */
  const attachSurface = (node: HTMLElement | null) => {
    surface.current = node;
    surfaceDrop.setNodeRef(node);
  };
  const session = useRef<DragSession | null>(null);
  /** 这一次按下之后有没有真的拖起来：拖过就不再把松手当成点击。 */
  const dragged = useRef(false);
  /**
   * 拖动中的样子：拖着谁、落在哪、压在什么门上。只活在这里，松手才交出去。
   *
   * `pending` 是它的镜像：松手那一刻要读最后落点与门，读 state 只会读到旧闭包里的值。
   */
  const [live, setLive] = useState<LiveDrag | null>(null);
  const pending = useRef<LiveDrag | null>(null);
  /** 只有自己的卡、且此刻能攒计划，拖到门上才亮。 */
  const canPlan = useRef(false);
  /** 松手才用得到：放进 ref 就不必因它的身份变化重新挂监听。 */
  const moveActor = useRef(onMoveActor);
  moveActor.current = onMoveActor;

  /**
   * 按下之后，移动与松手都听整个窗口：卡片在拖动中可能被重新插入文档，元素自己的
   * pointer capture 会被浏览器释放（`lostpointercapture`）。用 `useLayoutEffect`
   * 是因为监听赶在下一次 pointermove 之前就得挂上。
   */
  useLayoutEffect(() => {
    function onMove(event: PointerEvent) {
      const active = session.current;
      if (active === null || active.pointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - active.fromPointer.x;
      const dy = event.clientY - active.fromPointer.y;
      if (!dragged.current && dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) {
        return;
      }
      dragged.current = true;
      const point = clampToCanvas(
        { x: active.fromWorld.x + dx, y: active.fromWorld.y + dy },
        active.limits,
      );
      const next: LiveDrag = {
        actorId: active.actorId,
        point,
        door: canPlan.current ? doorUnder(point, stage.anchors, layout) : null,
      };
      pending.current = next;
      setLive(next);
    }

    function onEnd(event: PointerEvent) {
      const active = session.current;
      if (active === null || active.pointerId !== event.pointerId) {
        return;
      }
      session.current = null;
      const done = pending.current;
      pending.current = null;
      setLive(null);
      if (done === null) {
        return;
      }
      // 盖住门就压上去：卡叠在门卡上，门只露出上面那一条读数。
      moveActor.current(
        done.actorId,
        done.door === null ? done.point : stackAt(layout, done.door.anchorKey),
        done.door,
      );
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [layout, stage.anchors]);

  /** 拖着的那张读本地落点，其余读页面那份排布。 */
  function cardStyle(actorId: string): CSSProperties {
    const slot = slots.get(actorId);
    const point = live?.actorId === actorId ? live.point : slot;
    // 攒下这一趟之后我那张卡是歪的；它自己被拿起来时才摆正。
    const stacked = planned !== null && actorId === viewer.actorId && live?.actorId !== actorId;
    return {
      ...placeOf(point),
      // z 归「谁最后动过」，被 `__world` 的 isolation 关在画布内。
      zIndex: live?.actorId === actorId ? DRAGGING_Z : (slot?.z ?? 0),
      "--stack-tilt": stacked ? STACK_TILT : "0deg",
    } as CSSProperties;
  }

  /** 按下就记下起点与画布框：之后的移动只读差额。 */
  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, actorId: string) {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const slot = slots.get(actorId);
    if (slot === undefined) {
      return;
    }
    const element = event.currentTarget;
    const box = surface.current?.getBoundingClientRect() ?? null;
    session.current = {
      pointerId: event.pointerId,
      actorId,
      fromPointer: { x: event.clientX, y: event.clientY },
      fromWorld: { x: slot.x, y: slot.y },
      limits:
        box === null
          ? null
          : {
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              // 布局尺寸，不是悬浮放大之后的包围盒：夹边不该跟着放大抖。
              halfWidth: element.offsetWidth / 2,
              halfHeight: element.offsetHeight / 2,
              panX: canvas.pan.x,
              panY: canvas.pan.y,
            },
    };
    canPlan.current = moveAllowed && actorId === viewer.actorId;
    // 每次按下都从「还没拖」开始：拖到画布外松手那一次不会有 click 来收尾。
    dragged.current = false;
    pending.current = null;
  }

  /** 松手之后浏览器还会补一次 click：拖过的那一下只落位置，不再开浮窗。 */
  function openUnlessDragged(open: () => void) {
    // 用过一次就清掉：拖完之后按键盘 Enter（不走 pointerdown）也该开得开。
    const wasDragged = dragged.current;
    dragged.current = false;
    if (wasDragged) {
      return;
    }
    open();
  }

  return (
    <section
      className={canvas.dragging ? "stage-canvas stage-canvas--dragging" : "stage-canvas"}
      aria-label="当前舞台"
      ref={attachSurface}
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
        {/* 舞台：名字与在场人数；环境全文在点开的浮窗里。 */}
        <button
          type="button"
          className="stage-anchor stage-anchor--scene"
          style={placeOf(layout.scene)}
          aria-label={`舞台 ${stage.name} · ${stage.actors.length} 人`}
          onClick={onOpenStage}
        >
          <span className="stage-anchor__mark" aria-hidden="true" />
          <span className="stage-anchor__label">{stage.name}</span>
          <span className="stage-anchor__count" aria-hidden="true">
            {stage.actors.length} 人
          </span>
        </button>

        {stage.anchors.map((anchor) => {
          // 我的卡正压在这扇门上：只露出上面一条，等「推动」那一下。
          const stacked = planned?.anchorKey === anchor.key;
          const over = live?.door?.anchorKey === anchor.key;
          // 压着时只留这一趟要走的那条通道。
          const ways =
            stacked && planned !== null
              ? anchor.passages.filter((passage) => passage.stageId === planned.stageId)
              : anchor.passages;
          // 屋里的交互点也是卡；上面放着东西时再压一张写着那件的牌。
          if (anchor.passages.length === 0) {
            const top = anchor.items[0];
            return (
              <Fragment key={anchor.key}>
                <button
                  type="button"
                  className={"card anchor-card"}
                  style={placeOf(layout.anchors.get(anchor.key))}
                  aria-label={
                    top === undefined
                      ? `交互点 ${anchor.label} · 空着`
                      : `交互点 ${anchor.label} · 上面 ${anchor.items.length} 件`
                  }
                  onClick={() => onOpenAnchor(anchor)}
                >
                  <span className="card__kind">交互点</span>
                  <span className="card__title">{anchor.label}</span>
                  {top === undefined ? <span className="anchor-card__empty">空着</span> : null}
                </button>
                {top === undefined ? null : (
                  <button
                    type="button"
                    className={
                      anchor.items.length > 1
                        ? "card anchor-item anchor-item--pile"
                        : "card anchor-item"
                    }
                    style={
                      {
                        ...placeOf(anchorItemAt(layout, anchor.key)),
                        "--stack-tilt": STACK_TILT,
                      } as CSSProperties
                    }
                    aria-label={`${top.kindLabel} ${top.name} · 放在${anchor.label}上${
                      anchor.items.length > 1 ? ` · 上面共 ${anchor.items.length} 件` : ""
                    }`}
                    onClick={() =>
                      anchor.items.length > 1 ? onOpenItems(anchor) : onOpenItem(anchor, top)
                    }
                  >
                    {/* 压着不止一张时，这张牌讲「这一摞」而不是某一件。 */}
                    <span className="card__kind">
                      {anchor.items.length > 1 ? "堆叠" : top.kindLabel}
                    </span>
                    <span className="card__title">
                      {anchor.items.length > 1
                        ? `${top.name} 等 ${anchor.items.length} 件`
                        : top.name}
                    </span>
                  </button>
                )}
              </Fragment>
            );
          }
          return (
            <button
              key={anchor.key}
              type="button"
              className={`card passage-card${
                anchor.passages.some((passage) => passage.passage === "sealed")
                  ? " passage-card--sealed"
                  : ""
              }${stacked ? " passage-card--stacked" : ""}${over ? " passage-card--over" : ""}`}
              style={placeOf(layout.anchors.get(anchor.key))}
              aria-label={`联通点 ${anchor.label} · ${ways
                .map((passage) => `通往 ${passageTarget(passage)} · ${passageState(passage)}`)
                .join("，")}${stacked ? " · 待出发" : ""}`}
              onClick={() => onOpenAnchor(anchor)}
            >
              {stacked ? <span className="card__worn">待出发</span> : null}
              <span className="card__kind">联通点</span>
              <span className="card__title">{anchor.label}</span>
              {ways.map((passage) => (
                <span key={passage.stageId} className="card__to">
                  通往 {passageTarget(passage)} · {passageState(passage)}
                </span>
              ))}
            </button>
          );
        })}

        {stage.actors.map((actor) => {
          const dragging = live?.actorId === actor.actorId;
          const classes = [
            "card actor-card",
            actor.self ? "card--player actor-card--player" : "",
            actor.alive ? "" : "card--faded",
            dragging ? "actor-card--dragging" : "",
            actor.self && playerDrop.isOver && dropReady ? "actor-card--drop" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={actor.actorId}
              type="button"
              className={classes}
              style={cardStyle(actor.actorId)}
              ref={actor.self ? playerDrop.setNodeRef : undefined}
              aria-label={
                actor.self
                  ? `主角 ${viewer.name}（${wornSummary(worn)}）`
                  : `NPC ${actorLabel(actor)}`
              }
              data-actor-id={actor.actorId}
              onPointerDown={(event) => beginDrag(event, actor.actorId)}
              onClick={() =>
                openUnlessDragged(() => (actor.self ? onOpenPlayer() : onOpenNpc(actor)))
              }
            >
              {/* 玩家与 NPC 同一张卡，只多底下那三个槽的图标。 */}
              {actor.self ? (
                <PlayerCardFace name={viewer.name} worn={worn} />
              ) : (
                <>
                  <span className="card__kind">NPC</span>
                  <span className="card__title">{actorLabel(actor)}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * 把落点夹回画布：整张卡不跑出画布，否则被 `overflow: hidden` 切掉就再也拖不回来。
 *
 * 先按「屏幕位置 = 画布中心 + 平移 + 世界坐标」把画布框换算成世界坐标，再夹边；
 * 量不到尺寸时原样返回。
 */
function clampToCanvas(point: StagePoint, limits: Limits | null): StagePoint {
  if (limits === null || limits.width <= 0 || limits.height <= 0) {
    return point;
  }
  const centerX = limits.left + limits.width / 2 + limits.panX;
  const centerY = limits.top + limits.height / 2 + limits.panY;
  return {
    x: clamp(
      point.x,
      limits.left + EDGE_GAP + limits.halfWidth - centerX,
      limits.left + limits.width - EDGE_GAP - limits.halfWidth - centerX,
    ),
    y: clamp(
      point.y,
      limits.top + EDGE_GAP + limits.halfHeight - centerY,
      limits.top + limits.height - EDGE_GAP - limits.halfHeight - centerY,
    ),
  };
}

/** 卡比画布还大时两头会倒挂：放在正中，至少看得见一半。 */
function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return (min + max) / 2;
  }
  return Math.min(max, Math.max(min, value));
}

/** 卡心落在世界坐标那一点上（平移与缩放见 `.stage-canvas .actor-card`）。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}

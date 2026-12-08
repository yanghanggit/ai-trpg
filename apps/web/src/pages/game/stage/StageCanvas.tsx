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
import { actorLabel } from "../actorLabel";
import { SelfCardFace, type WornSlot, wornSummary } from "../deck/SelfCard";
import { OTHER_ACTOR_KIND, type StageActor } from "../OtherActorDetail";
import { passageState, passageTarget } from "../passageWords";
import { type PanControl, useCanvasPan } from "../useCanvasPan";
import { SELF_CARD_DROP_ID, STAGE_SURFACE_DROP_ID } from "./dropIntent";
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

/** 拖起来要走过这么多像素才算拖动：阈值之内仍然是一次点击（点开浮窗）。 */
const DRAG_THRESHOLD = 6;

/** 拖起来的那张卡显式抬到最高：拖过去时它该压在别人上面。 */
const DRAGGING_Z = 999;

/** 卡片离画布边留的一条缝：贴边站住，卡本身不被画布的 `overflow: hidden` 切掉。 */
const EDGE_GAP = 8;

/**
 * 一张卡压在另一张上时歪多少：歪一点点，两条边才对得出来是两张牌。
 *
 * 两处共用：我的卡压在门卡上、一摞道具压在交互点卡上。两处都往右倾，
 * 于是露出来的是底下那张的左上角——正是它的类别与名字所在。
 */
const STACK_TILT = "2.8deg";

/**
 * 夹边用的一份量：画布框、卡片半宽高、以及按下那一刻的平移量。
 *
 * 它在按下时量一次就够了——拖动期间画布不会跟着动（卡上按下时不启动平移）。
 */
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

/** 一次拖动：从哪个指针、拖的是谁、按下时手指与卡片各自在哪。 */
type DragSession = {
  pointerId: number;
  actorId: string;
  fromPointer: StagePoint;
  fromWorld: StagePoint;
  limits: Limits | null;
};

/**
 * 当前舞台的画布：画的是这一间屋子，不是已知地图。
 *
 * 画布摆得像一张牌桌：桌心是舞台本身（一颗珠子，点开是舞台浮窗：环境全文），
 * 左边一列是屋里可以摸的锚点，右边一列是在场所有人的卡，桌沿（上方）是通向别处的门。
 * 攒下「走这一趟」之后，我那张卡压到门卡上（`stackAt`），门只露出上面那一条读数。
 * 卡只有一种写法——类别 + 名字；自己的那张底下多三个槽的图标（穿着就亮），
 * 门的那张底下多一行「通往哪、通不通」。点自己的卡进角色详情（换装在里面），
 * 点旁人的卡进角色的面板，点门进锚点的面板。
 *
 * 角色卡可以拖：位置是玩牌的人自己摆的（`useStageLayout`），只活在这次会话里。
 * 拖的是排布不是画布——卡上按下不会带动世界；想摆到画布外面，先把画布挪一下让出位置。
 *
 * 它也是手牌的两个落点：自己那张卡 = 穿上，整块画布 = 放弃。
 *
 * 环境描写不铺在这里：它是给画布背板（将来的舞台图）准备的文本，折在舞台那颗珠子里。
 *
 * 「去哪儿」也不在这张画布上：地图是菜单里的一个入口。两张画布都能拖，坐标由
 * `layoutStage` 给出，画布比屏幕大就裁掉——想铺得更开只改那一个纯函数。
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
  onOpenSelf,
  onOpenActor,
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
  onOpenSelf: () => void;
  onOpenActor: (actor: StageActor) => void;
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
  /** 自己那张卡：手牌落到这里 = 穿上。 */
  const selfDrop = useDroppable({ id: SELF_CARD_DROP_ID });
  /** 同一个 `<section>` 既给夹边量尺寸，也是落点。 */
  const attachSurface = (node: HTMLElement | null) => {
    surface.current = node;
    surfaceDrop.setNodeRef(node);
  };
  const session = useRef<DragSession | null>(null);
  /** 这一次按下之后有没有真的拖起来：拖过就不再把松手当成点击。 */
  const dragged = useRef(false);
  /** 按下的那张卡（可能还没越过阈值）：它一变就挂上/摘下全局的指针监听。 */
  const [pressed, setPressed] = useState<string | null>(null);
  /**
   * 拖动中的位置：只活在这里，松手才交出去。
   *
   * 拖的是位置，不该每动一像素就重画整页（手牌、控制区、浮窗都在同一棵树上）。
   * `pending` 是它的镜像：松手那一刻要读最后落点，读 state 只会读到旧闭包里的值。
   */
  const [live, setLive] = useState<{ actorId: string; point: StagePoint } | null>(null);
  const pending = useRef<{ actorId: string; point: StagePoint } | null>(null);
  /**
   * 拖到哪扇门上了：门亮起来，松手就攒成「走这一趟」。
   *
   * 只有自己的卡、且此刻能攒计划时才算——旁的卡拖到门上只是挪位置，不该亮。
   */
  const [overDoor, setOverDoor] = useState<DoorHit | null>(null);
  const canPlan = useRef(false);

  /**
   * 按下之后，移动与松手都听整个窗口的。
   *
   * 不靠元素自己的 pointer capture：卡片在拖动中一旦被重新插入文档，捕获会被浏览器
   * 释放（`lostpointercapture`），拖动就只走第一步；手快于卡片时也会断。
   * 用 `useLayoutEffect` 而不是 `useEffect`：监听要在下一次 pointermove 之前就挂上。
   */
  /** 松手那一刻要读的门：`onEnd` 里读 state 只会读到旧闭包里的值。 */
  const overDoorRef = useRef<DoorHit | null>(null);
  overDoorRef.current = overDoor;

  useLayoutEffect(() => {
    if (pressed === null) {
      return;
    }

    function onMove(event: PointerEvent) {
      const active = session.current;
      if (active === null || active.pointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - active.fromPointer.x;
      const dy = event.clientY - active.fromPointer.y;
      // 阈值之内还当是点击：不然想点开详情的人每次都会把卡搓动一两个像素。
      if (!dragged.current && dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) {
        return;
      }
      dragged.current = true;
      const next = {
        actorId: active.actorId,
        point: clampToCanvas(
          { x: active.fromWorld.x + dx, y: active.fromWorld.y + dy },
          active.limits,
        ),
      };
      pending.current = next;
      setLive(next);
      setOverDoor(canPlan.current ? doorUnder(next.point, stage.anchors, layout) : null);
    }

    function onEnd(event: PointerEvent) {
      const active = session.current;
      if (active === null || active.pointerId !== event.pointerId) {
        return;
      }
      session.current = null;
      setPressed(null);
      const done = pending.current;
      const door = overDoorRef.current;
      pending.current = null;
      setLive(null);
      setOverDoor(null);
      // 拖过才落位：没越过阈值的一次点击不动排布。
      if (done !== null) {
        // 盖住门就压上去：卡像一张牌叠在门卡上，门露出上面那条读数。
        onMoveActor(
          done.actorId,
          door === null ? done.point : stackAt(layout, door.anchorKey),
          door,
        );
      }
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [pressed, onMoveActor, layout, stage.anchors]);

  /** 每张卡此刻该摆在哪：拖着的那张读本地落点，其余读页面那份排布。 */
  function cardStyle(actorId: string): CSSProperties {
    const slot = slots.get(actorId);
    const point = live?.actorId === actorId ? live.point : slot;
    // 攒下了这一趟：我那张卡歪着压在门卡上；我把它拿起来那一刻才摆正。
    // 判据是「这一张」在不在手上——别人被拖动不该把这张也扶正。
    const stacked = planned !== null && actorId === viewer.actorId && live?.actorId !== actorId;
    return {
      ...placeOf(point),
      // 叠放按「谁最后动过」：拖起来的那张先抬到最高，松手后才落回它的层。
      // 这些 z 被 `__world` 的 isolation 关在画布内，不会压到工具条与播放键。
      zIndex: live?.actorId === actorId ? DRAGGING_Z : (slot?.z ?? 0),
      "--stack-tilt": stacked ? STACK_TILT : "0deg",
    } as CSSProperties;
  }

  /** 从卡片自己开始拖：量一次画布与卡片，之后只读差额。 */
  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, actorId: string) {
    // 只接主键：右键与中键不挪卡。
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
    // 只有自己的卡、且此刻能攒计划，拖到门上才亮。
    canPlan.current = moveAllowed && actorId === viewer.actorId;
    // 每一次按下都从「还没拖」开始：拖到画布外松手那次不会有 click，不能把它带下去。
    dragged.current = false;
    pending.current = null;
    setPressed(actorId);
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

  /** 两张卡共用的一套指针事件：按下开始算差额，移动与松手都在窗口上听。 */
  function dragHandlers(actorId: string) {
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => beginDrag(event, actorId),
    };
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
        {/* 舞台本身：名字加在场人数。环境全文在点开的浮窗里，出口在「世界」那张图上。 */}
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
          // 我的卡正压在这扇门上：门只露出上面一条，等「推动」那一下。
          const stacked = planned?.anchorKey === anchor.key;
          const over = overDoor?.anchorKey === anchor.key;
          // 压着的时候只留这一趟要走的那条：另一条通道是岔路，不是这一趟。
          const ways =
            stacked && planned !== null
              ? anchor.passages.filter((passage) => passage.stageId === planned.stageId)
              : anchor.passages;
          // 屋里的锚点也是卡，与门卡同一个比例。上面放着东西时再压一张写着那件东西的牌：
          // 「这台面上有一件能拿的东西」是画布上的一个事实，不该只写在点开之后。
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
                    // 歪的角度与「我的卡压在门卡上」同一个数：两处都是两张牌错开。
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
                    {/* 压着不止一张时，这张牌讲的是「这一摞」而不是某一件：
                        类型写「堆叠」，标题写最上面那件 + 共几件。 */}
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
          // 自己：卡面与旁人同款，底下多三个槽的图标。
          if (actor.self) {
            return (
              <button
                key={actor.actorId}
                type="button"
                className={`card card--self actor-card actor-card--self${
                  dragging ? " actor-card--dragging" : ""
                }${selfDrop.isOver && dropReady ? " actor-card--drop" : ""}`}
                style={cardStyle(actor.actorId)}
                ref={selfDrop.setNodeRef}
                aria-label={`主角 ${viewer.name}（${wornSummary(worn)}）`}
                data-actor-id={viewer.actorId}
                {...dragHandlers(actor.actorId)}
                onClick={() => openUnlessDragged(onOpenSelf)}
              >
                <SelfCardFace name={viewer.name} worn={worn} />
              </button>
            );
          }
          return (
            <button
              key={actor.actorId}
              type="button"
              className={`card actor-card${actor.alive ? "" : " card--faded"}${
                dragging ? " actor-card--dragging" : ""
              }`}
              style={cardStyle(actor.actorId)}
              aria-label={`${OTHER_ACTOR_KIND} ${actorLabel(actor)}`}
              data-actor-id={actor.actorId}
              {...dragHandlers(actor.actorId)}
              onClick={() => openUnlessDragged(() => onOpenActor(actor))}
            >
              <span className="card__kind">{OTHER_ACTOR_KIND}</span>
              <span className="card__title">{actorLabel(actor)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * 把落点夹回画布：卡可以摆到任何地方，但不许整张跑出画布（那边被 `overflow: hidden` 切掉，
 * 就再也拖不回来了）。想摆得更远，先挪画布——平移一改，「画布里」这一圈也跟着挪。
 *
 * 坐标是「世界」坐标（原点在画布中心），屏幕位置 = 画布中心 + 平移 + 世界坐标，
 * 所以夹边要先把画布框换算回同一套坐标。量不到尺寸（没有布局的环境）时原样返回。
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

/** 卡比画布还大时两头会倒挂：那就放在正中，至少还看得见一半。 */
function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return (min + max) / 2;
  }
  return Math.min(max, Math.max(min, value));
}

/** 世界坐标 → 画布坐标：元素自己的中心落在那个点上（见 CSS 的 translate(-50%,-50%)）。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}

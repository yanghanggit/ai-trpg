import { useDroppable } from "@dnd-kit/core";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { selfLabelOf } from "../../../features/games/actorName";
import { labeledStageName } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf, TrueNames } from "../../../features/games/useStageRoster";
import type { DraftDialogue, DraftMove as PlannedMove } from "../../../features/turns/turnDraft";
import { actorLabel, type StageActor } from "../actors/actorLabel";
import type { WornSlot } from "../deck/CardFoot";
import ActorCard from "./ActorCard";
import AnchorCard, { type PickupPlan } from "./AnchorCard";
import AnnounceCard from "./AnnounceCard";
import DialoguePile from "./DialoguePile";
import { STAGE_SURFACE_DROP_ID } from "./dropIntent";
import GateCard from "./GateCard";
import {
  COVER_DX,
  COVER_DY,
  fitPan,
  layoutStage,
  type PassageHit,
  passageSlotAt,
  passageUnder,
  STAGE_CARD_SIZE,
  type StageBounds,
  type StagePoint,
} from "./stageView";
import { type PanControl, useCanvasPan } from "./useCanvasPan";
import type { StageSlot } from "./useStageLayout";

type Anchor = GameView["stage"]["anchors"][number];
type Gate = GameView["stage"]["gates"][number];

/** 越过这个距离才算拖动：阈值之内仍然是一次点击（点开浮窗）。 */
const DRAG_THRESHOLD = 6;

const DRAGGING_Z = 999;

/** 卡与画布边之间留的缝：贴边站住时不被画布的 `overflow: hidden` 切掉。 */
const EDGE_GAP = 8;

/** 草稿牌压在目标卡上的偏移：与屉里那张盖牌同一组数。 */
const PILE_DX = STAGE_CARD_SIZE.width * COVER_DX;
const PILE_DY = STAGE_CARD_SIZE.width * COVER_DY;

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

/** 拖动中的样子：拖着人、或拖着锚点，落在哪；`passage` 只表示指针此刻悬在哪只槽上。 */
type LiveDrag =
  | { kind: "actor"; actorId: string; point: StagePoint; passage: PassageHit | null }
  | { kind: "anchor"; anchorKey: string; point: StagePoint };

/** 一次拖动：哪个指针、拖谁、按下时指针与卡片各自在哪。 */
type DragSession =
  | {
      kind: "actor";
      pointerId: number;
      actorId: string;
      fromPointer: StagePoint;
      fromWorld: StagePoint;
      limits: Limits | null;
    }
  | {
      kind: "anchor";
      pointerId: number;
      anchorKey: string;
      fromPointer: StagePoint;
      fromWorld: StagePoint;
      limits: Limits | null;
    };

/**
 * 当前舞台的画布：舞台、交互点卡与它右侧的屉、门、在场的卡，位置由 `layoutStage` 给。
 *
 * 卡的位置只活在这次会话里（`useStageLayout`）；卡上按下不带动画布。它同时是手牌的两个
 * 落点：自己那张卡 = 穿上，整块画布 = 放弃。
 */
export default function StageCanvas({
  view,
  slots,
  anchorSlots,
  pan,
  surfaceRef,
  dropReady,
  onMoveActor,
  onMoveAnchor,
  worn,
  fullInfo,
  moveAllowed,
  planned,
  pickup,
  announce,
  dialogues,
  onOpenStage,
  onOpenAnchor,
  onOpenGate,
  onOpenItem,
  onOpenSelf,
  onOpenNpc,
  onOpenAnnounce,
  onOpenDialogues,
  trueNames,
  trueStageNameOf,
}: {
  view: GameView;
  /** 每张角色卡此刻摆在哪（初始排布，或玩家挪过之后的排布）。 */
  slots: ReadonlyMap<string, StageSlot>;
  /** 每只锚点此刻摆在哪：锚点卡与右侧的屉一起挪。 */
  anchorSlots: ReadonlyMap<string, StageSlot>;
  /** 视口的平移量：由页面拿着，看完世界地图回来还停在原处。 */
  pan: PanControl;
  /** 画布那块：页面拿它把松手处换算成世界坐标（拖出来的牌落在指针处）。 */
  surfaceRef?: RefObject<HTMLElement | null>;
  /** 此刻拖着的这张手牌能不能落到自己身上。 */
  dropReady: boolean;
  /** 松手落位：`passage` 是这一次嵌进的卡槽（没嵌进去就是 null），攒计划由页面决定。 */
  onMoveActor: (actorId: string, point: StagePoint, passage: PassageHit | null) => void;
  /** 锚点卡松手落位：它右侧的屉跟着这张卡走。 */
  onMoveAnchor: (anchorKey: string, point: StagePoint) => void;
  /** 自己身上那三格此刻穿着什么：主角卡的图标读它（含未提交的换装）。 */
  worn: readonly WornSlot[];
  /** 「NPC 角色详情显示完整信息」：别人的卡也画那条读数。 */
  fullInfo: boolean;
  onOpenStage: () => void;
  onOpenAnchor: (anchor: Anchor) => void;
  /** 点开通路浮窗：只展示抽象通路与可选布景，不混进锚点详情。 */
  onOpenGate: (gate: Gate) => void;
  /** 锚点上那件东西本身：点的是牌，就开这件牌的详情，不绕到整处交互点。 */
  onOpenItem: (anchor: Anchor, item: Anchor["items"][number]) => void;
  /** 点开自己那张卡：角色详情（换装在里面）。 */
  onOpenSelf: () => void;
  /** 点开 NPC 的卡：他自己那一份面板（只到投影为止）。 */
  onOpenNpc: (actor: StageActor) => void;
  /** 点开桌上那张宣告牌：写或改那一句。 */
  onOpenAnnounce: () => void;
  /** 点开某个人身上的对话草稿：一条就直接写，多了是名单。 */
  onOpenDialogues: (actor: StageActor) => void;
  /** 拖自己的卡进卡槽能不能攒计划：轮到自己、这一回合没定换装、也没在提交。 */
  moveAllowed: boolean;
  /** 已经攒下的那一趟：我那张卡嵌在这只卡槽里，胶囊写目的地。 */
  planned: PlannedMove | null;
  /** 草稿里的拾取：盖在哪一件上、盖牌长什么样。 */
  pickup: PickupPlan;
  /** 草稿里的那一句：牌摆在哪儿、写了什么（空串 = 放下还没写）；`null` = 桌上没这张牌。 */
  announce: { at: StageSlot; message: string } | null;
  /** 草稿里的对话：按 `targetSignatureSeq` 挂在谁身上。 */
  dialogues: readonly DraftDialogue[];
  /** 调试时用真名顶掉称呼；`null` 就是照投影写。 */
  trueNames: TrueNames | null;
  /** 调试时用真名与序号顶掉没去过的舞台展示占位；`null` 就是照投影写。 */
  trueStageNameOf: StageTrueNameOf | null;
}) {
  const { stage, viewer } = view;
  const stageLabel = labeledStageName(stage);
  const viewerName = selfLabelOf(view);
  const layout = useMemo(() => layoutStage(stage), [stage]);
  const canvas = useCanvasPan(pan);
  const surface = useRef<HTMLElement>(null);
  /** 世界层：量内容占多大时从这儿往下数。 */
  const world = useRef<HTMLDivElement>(null);
  /** 画布底面：手牌落在这里 = 放弃。 */
  const surfaceDrop = useDroppable({ id: STAGE_SURFACE_DROP_ID });
  /** 同一个 `<section>` 既给夹边量尺寸，也是落点。 */
  const attachSurface = (node: HTMLElement | null) => {
    surface.current = node;
    if (surfaceRef !== undefined) {
      surfaceRef.current = node;
    }
    surfaceDrop.setNodeRef(node);
  };
  /**
   * 「装下这一刻」：换屋子、按复位、画布尺寸变了时按当下的内容摆一次视口。
   * 玩家自己拖过就不再抢；投影更新（有人来去、道具变动）不重摆。
   */
  const fitted = useRef<{ stageId: string; token: number; width: number; height: number } | null>(
    null,
  );
  const fitViewport = () => {
    const element = surface.current;
    if (element === null) {
      return;
    }
    const done = fitted.current;
    const sameRoom = done !== null && done.stageId === stage.id && done.token === pan.fitToken;
    if (sameRoom && pan.touched) {
      return;
    }
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (width <= 0 || height <= 0) {
      return;
    }
    if (sameRoom && done.width === width && done.height === height) {
      return;
    }
    const bounds = measureContent();
    if (bounds === null) {
      return;
    }
    fitted.current = { stageId: stage.id, token: pan.fitToken, width, height };
    pan.fitTo(fitPan(bounds, { width, height }));
  };

  /**
   * 内容此刻占了多大（世界坐标）：量画面上画出来的盒子。
   * 不能按 `stageView` 的预留尺寸算——那里按卡片最大宽预留，窄窗口下比实际宽。
   */
  const measureContent = (): StageBounds | null => {
    const layer = world.current;
    const element = surface.current;
    if (layer === null || element === null) {
      return null;
    }
    const frame = element.getBoundingClientRect();
    // 世界原点此刻落在屏幕的哪一点：画布中心 + 视口平移量。
    const originX = frame.left + frame.width / 2 + canvas.pan.x;
    const originY = frame.top + frame.height / 2 + canvas.pan.y;
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;
    for (const node of layer.querySelectorAll("*")) {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      left = Math.min(left, rect.left - originX);
      right = Math.max(right, rect.right - originX);
      top = Math.min(top, rect.top - originY);
      bottom = Math.max(bottom, rect.bottom - originY);
    }
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return null;
    }
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      width: right - left,
      height: bottom - top,
    };
  };
  /** 观察回调读到的是最新一次渲染的那份读数。 */
  const fitRef = useRef(fitViewport);
  fitRef.current = fitViewport;
  /** 正盯着哪一个画布节点：重挂之后要换成盯新节点。 */
  const watching = useRef<{ node: HTMLElement; observer: ResizeObserver } | null>(null);

  // 尺寸变化不一定带来渲染，所以除了每次渲染都试一遍，还盯着画布自己的尺寸。
  useLayoutEffect(() => {
    fitViewport();
    const node = surface.current;
    if (node === null || typeof ResizeObserver === "undefined") {
      return;
    }
    if (watching.current?.node === node) {
      return;
    }
    watching.current?.observer.disconnect();
    const observer = new ResizeObserver(() => fitRef.current());
    observer.observe(node);
    watching.current = { node, observer };
  });

  useEffect(
    () => () => {
      watching.current?.observer.disconnect();
      watching.current = null;
    },
    [],
  );

  /** 宽屏才有地方把锚点列再往左让；窄屏保持不裁切。 */
  const [anchorShift, setAnchorShift] = useState(0);
  const anchorShiftRef = useRef(0);
  anchorShiftRef.current = anchorShift;

  useLayoutEffect(() => {
    const element = surface.current;
    if (element === null) {
      return;
    }
    const update = () => {
      // 1440 左右约 24px，1280 以下不挪：再左就贴到左缘了。
      const next = Math.max(0, Math.min(24, Math.round((element.clientWidth - 1260) * 0.15)));
      anchorShiftRef.current = next;
      setAnchorShift(next);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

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
  const moveAnchor = useRef(onMoveAnchor);
  moveAnchor.current = onMoveAnchor;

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
      const raw = clampToCanvas(
        { x: active.fromWorld.x + dx, y: active.fromWorld.y + dy },
        active.limits,
      );
      if (active.kind === "anchor") {
        const next: LiveDrag = { kind: "anchor", anchorKey: active.anchorKey, point: raw };
        pending.current = next;
        setLive(next);
        return;
      }
      const passage = canPlan.current ? passageUnder(raw, stage.gates, layout) : null;
      // 拖动中卡跟手；槽只亮落点，松手才吸进槽心。
      const next: LiveDrag = {
        kind: "actor",
        actorId: active.actorId,
        point: raw,
        passage,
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
      if (done.kind === "anchor") {
        // 存的是世界坐标：把这一屏的临时左移加回去，下次仍从同一个位置算起。
        moveAnchor.current(done.anchorKey, {
          x: done.point.x + anchorShiftRef.current,
          y: done.point.y,
        });
      } else {
        // 落在槽上才吸槽心，否则用松手处。
        moveActor.current(
          done.actorId,
          done.passage === null ? done.point : passageSlotAt(layout, done.passage.gateKey),
          done.passage,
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
  }, [layout, stage.gates]);

  /** 草稿牌盖在卡上的位置：与盖牌同一组偏移。 */
  function pileStyle(actorId: string): CSSProperties {
    const point = cardPoint(actorId);
    return {
      left: point.x + PILE_DX,
      top: point.y + PILE_DY,
      zIndex: point.z,
    };
  }

  /** 拖着的那张读本地落点，其余读页面那份排布。 */
  function cardPoint(actorId: string): StageSlot {
    const slot = slots.get(actorId);
    const dragging = live?.kind === "actor" && live.actorId === actorId;
    const at = dragging ? live.point : slot;
    return {
      x: at?.x ?? 0,
      y: at?.y ?? 0,
      // z 归「谁最后动过」，被 `__world` 的 isolation 关在画布内。
      z: dragging ? DRAGGING_Z : (slot?.z ?? 0),
    };
  }

  /** 锚点的锚点卡跟着指针走，右侧的屉由 CSS 挂在卡上，一起走。 */
  function anchorStyle(anchorKey: string): CSSProperties {
    const slot = anchorSlots.get(anchorKey);
    const dragging = live?.kind === "anchor" && live.anchorKey === anchorKey;
    return {
      left: dragging ? live.point.x : (slot?.x ?? 0) - anchorShift,
      top: dragging ? live.point.y : (slot?.y ?? 0),
      zIndex: dragging ? DRAGGING_Z : (slot?.z ?? 0),
    };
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
      kind: "actor",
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

  /** 拖锚点卡：只挪位置，不带任何计划；屉跟着卡走。 */
  function beginAnchorDrag(event: ReactPointerEvent<HTMLButtonElement>, anchorKey: string) {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const slot = anchorSlots.get(anchorKey);
    if (slot === undefined) {
      return;
    }
    const element = event.currentTarget;
    const box = surface.current?.getBoundingClientRect() ?? null;
    session.current = {
      kind: "anchor",
      pointerId: event.pointerId,
      anchorKey,
      fromPointer: { x: event.clientX, y: event.clientY },
      // 渲染时锚点列临时左移了，拖拽也从这一份屏幕位置算起。
      fromWorld: { x: slot.x - anchorShift, y: slot.y },
      limits:
        box === null
          ? null
          : {
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              halfWidth: element.offsetWidth / 2,
              halfHeight: element.offsetHeight / 2,
              panX: canvas.pan.x,
              panY: canvas.pan.y,
            },
    };
    canPlan.current = false;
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
        ref={world}
        className="stage-canvas__world"
        style={{ transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px)` }}
      >
        {/* 舞台：名字与在场人数；环境全文在点开的浮窗里。 */}
        <button
          type="button"
          className="stage-anchor stage-anchor--scene"
          style={placeOf(layout.scene)}
          aria-label={`舞台 ${stageLabel} · ${stage.actors.length} 人`}
          onClick={onOpenStage}
        >
          <span className="stage-anchor__mark" aria-hidden="true" />
          <span className="stage-anchor__label">{stageLabel}</span>
          <span className="stage-anchor__count" aria-hidden="true">
            {stage.actors.length} 人
          </span>
        </button>

        {/* 桌上那张宣告牌：草稿里的一条。点开是写它的那一层；拖回手牌就是撤回。 */}
        {announce === null ? null : (
          <AnnounceCard
            style={{
              ...placeOf(announce.at),
              zIndex: announce.at.z,
            }}
            message={announce.message}
            onOpen={onOpenAnnounce}
          />
        )}

        {stage.gates.map((gate) => {
          // 这一趟已嵌在这只槽。
          const armed = planned?.gateKey === gate.key ? planned : null;
          const over = live?.kind === "actor" && live.passage?.gateKey === gate.key;
          // 能攒计划时，开着的槽显示落点。
          const showSlot = live?.kind === "actor" && live.actorId === viewer.actorId && moveAllowed;
          return (
            <GateCard
              key={gate.key}
              gate={gate}
              point={layout.gates.get(gate.key)}
              armed={armed}
              over={over}
              showSlot={showSlot}
              trueStageNameOf={trueStageNameOf}
              onOpen={() => openUnlessDragged(() => onOpenGate(gate))}
            />
          );
        })}

        {stage.anchors.map((anchor) => {
          const dragging = live?.kind === "anchor" && live.anchorKey === anchor.key;
          return (
            <AnchorCard
              key={anchor.key}
              anchor={anchor}
              style={anchorStyle(anchor.key)}
              dragging={dragging}
              pickup={pickup}
              onPointerDown={(event) => beginAnchorDrag(event, anchor.key)}
              onOpenAnchor={() => openUnlessDragged(() => onOpenAnchor(anchor))}
              onOpenItem={onOpenItem}
            />
          );
        })}

        {stage.actors.map((actor) => {
          const active = live?.kind === "actor" && live.actorId === actor.actorId ? live : null;
          const dragging = active !== null;
          return (
            <ActorCard
              key={actor.actorId}
              actor={actor}
              label={actorLabel(actor, trueNames?.ofActor(actor.actorId))}
              point={cardPoint(actor.actorId)}
              dragging={dragging}
              // 嵌在槽里时给卡面下沉阴影。
              embedded={planned !== null && actor.self && !dragging}
              viewerName={viewerName}
              selfWorn={worn}
              fullInfo={fullInfo}
              dropReady={dropReady}
              onPointerDown={(event) => beginDrag(event, actor.actorId)}
              onOpen={() => openUnlessDragged(() => (actor.self ? onOpenSelf() : onOpenNpc(actor)))}
            />
          );
        })}

        {/* 草稿牌排在所有卡之后：它压在卡上，排在前面就会被卡盖住。 */}
        {stage.actors.map((actor) => {
          const mine = dialogues.filter((entry) => entry.targetSignatureSeq === actor.signatureSeq);
          return mine.length === 0 ? null : (
            <DialoguePile
              key={actor.signatureSeq}
              target={actor.signatureSeq}
              targetLabel={actorLabel(actor, trueNames?.ofActor(actor.actorId))}
              dialogues={mine}
              style={pileStyle(actor.actorId)}
              onOpen={() => openUnlessDragged(() => onOpenDialogues(actor))}
            />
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

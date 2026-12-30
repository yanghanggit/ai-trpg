import type { PlayerAction } from "@ai-trpg/api-client/orchestration";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import { RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildEventContext } from "../../features/events/eventContext";
import { useEventQueue } from "../../features/events/useEventQueue";
import { selfLabelOf } from "../../features/games/actorName";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { type StageTrueNameOf, trueNamesIn } from "../../features/games/useStageRoster";
import { describeStep } from "../../features/turns/stepWords";
import {
  type DialogueKind,
  EMPTY_DRAFT,
  plannedAnnounceOf,
  plannedDialoguesOf,
  plannedEmanateOf,
  plannedMoveOf,
  plannedPickupOf,
} from "../../features/turns/turnDraft";
import { describePlan } from "../../features/turns/turnPlan";
import type { StageActor } from "./actors/actorLabel";
import { wornSlotsOf } from "./deck/CardFoot";
import { actionCard, cardsOf } from "./deck/card";
import HandRow from "./deck/HandRow";
import { useDeck } from "./deck/useDeck";
import { useRevealCard } from "./deck/useRevealCard";
import EventDialogHost from "./events/EventDialogHost";
import { useUnreadMessages } from "./history/useUnreadMessages";
import MapCanvas from "./map/MapCanvas";
import PlayKey from "./PlayKey";
import SeatConsole from "./SeatConsole";
import { StageEdgeTabs, StageNotice } from "./StageChrome";
import type { MenuChoice } from "./sheets/MenuDialog";
import StageSheets from "./sheets/StageSheets";
import { MENU_SHEETS, openedHandCardId, useSheets } from "./sheets/useSheets";
import type { DialogueDrag } from "./stage/dropIntent";
import StageBubbles from "./stage/StageBubbles";
import StageCanvas from "./stage/StageCanvas";
import type { PickupContainer, StageItem } from "./stage/StageItemSlot";
import { type PassageHit, type StagePoint, worldPointAt } from "./stage/stageView";
import { useAppearanceBubble } from "./stage/useAppearanceBubble";
import { useStagePan } from "./stage/useCanvasPan";
import { usePlacedBubbles } from "./stage/usePlacedBubbles";
import { useSeatDrag } from "./stage/useSeatDrag";
import { useStageLayout } from "./stage/useStageLayout";
import type { StagePageProps } from "./stagePageProps";

type Item = GameView["viewer"]["items"][number];
type Gate = GameView["stage"]["gates"][number];

/** 清单里那一张动作牌的面：这张牌已经在桌上，所以不从手牌里找。 */
function actionCardOf(actions: readonly ViewerAction[] | undefined, kind: PlayerAction["kind"]) {
  const action = actions?.find((entry) => entry.kind === kind);
  return action === undefined ? null : actionCard(action);
}

/**
 * 换装后自动弹泡泡：目前关着，机制在（`useAppearanceBubble` + `StageBubbles`）。
 * 要恢复就改成 true，别删那两处。
 */
const APPEARANCE_BUBBLE_ENABLED = false;

const NO_EVENTS: readonly GameMessage[] = [];

/**
 * 舞台页：一位观看者此刻所见的这一个舞台（契约里的 `ActorView.stage`），只吃投影。
 *
 * 版面：画布（舞台 / 世界地图同一槽位）+ 手牌行 + 右下控制区 + 左右两条边缘键；
 * 局级页面（配置、回放）不归它管。
 */
export default function StagePage({
  view,
  renderHistory,
  renderActions,
  renderSaves,
  notice,
  round,
  play,
  equipment,
  actions,
  draft = EMPTY_DRAFT,
  planMove,
  planPickup,
  planAnnounce,
  planEmanate,
  dialogues,
  addIdentity,
  discardDraft,
  roster,
  revealNames = false,
  revealStageNames = false,
  npcFullInfo = false,
  showTurnOrderProjectionOnMap = false,
  events,
  eventsSuspended = false,
}: StagePageProps) {
  const eventContext = useMemo(() => buildEventContext(view, roster), [view, roster]);
  const eventQueue = useEventQueue({
    messages: events?.messages ?? NO_EVENTS,
    baseline: events?.baseline ?? Number.MAX_SAFE_INTEGER,
    context: eventContext,
    mode: events?.mode ?? "viewer",
    revealNames,
    revealStageNames,
  });
  const trueNames = useMemo(
    () => (revealNames ? trueNamesIn(roster, view.stage.id) : null),
    [revealNames, roster, view.stage.id],
  );
  const trueStageNameOf = useMemo<StageTrueNameOf | null>(
    () => (revealStageNames ? (trueNamesIn(roster, view.stage.id)?.ofStage ?? null) : null),
    [revealStageNames, roster, view.stage.id],
  );
  const { sheets, topSheet, layerDetailOpen, open, close, replaceWith, openLayer, openHandCard } =
    useSheets();
  /** 画布槽位现在画哪一张：舞台或世界地图。 */
  const [canvasView, setCanvasView] = useState<"stage" | "map">("stage");
  const { stage } = view;
  const viewer = view.viewer;
  /** 这一回合打算走的那一趟：它与拾取、换装互斥，非对话动作只有一格。 */
  const plannedMove = plannedMoveOf(draft);
  /** 这一回合打算拾起的那一件：同一格，与走互斥。 */
  const plannedPickup = plannedPickupOf(draft);
  /** 这一回合要公开说的那一句：放下还没写就是空串。 */
  const announced = plannedAnnounceOf(draft);
  /** 这一回合要发出的公开表示：与宣告同格。 */
  const emanated = plannedEmanateOf(draft);
  /** 这一回合要说的那几句：按草稿顺序，各自挂在谁身上由 `target` 说。 */
  const plannedDialogues = useMemo(() => plannedDialoguesOf(draft), [draft]);
  /**
   * 已经放到桌上的那几张牌：牌在桌上，手牌里就没有——拾取、宣告、发出、说话与耳语同理。
   * 拖回手牌时它们才回来。
   */
  const placedKinds = useMemo(() => {
    const kinds = new Set<string>();
    if (plannedPickup !== null) {
      kinds.add("pickup");
    }
    if (announced !== null) {
      kinds.add("announce");
    }
    if (emanated !== null) {
      kinds.add("emanate");
    }
    for (const entry of plannedDialogues) {
      kinds.add(entry.kind);
    }
    return kinds;
  }, [plannedPickup, announced, emanated, plannedDialogues]);
  const cards = useMemo(
    () =>
      cardsOf(
        viewer.items,
        actions?.filter((action) => !placedKinds.has(action.kind)),
        viewer.statusEffects,
      ),
    [viewer.items, actions, placedKinds, viewer.statusEffects],
  );
  // 动作牌与状态效果牌也进整理，但只能待在第一行：钉住的 id 交给 `useDeck`。
  const deck = useDeck(cards.all, cards.pinned);
  const pinnedIds = useMemo(() => new Set(cards.pinned), [cards]);
  const { seatRow, reveal } = useRevealCard(deck.rows);
  /** 主角卡上的三个槽图标：穿着就亮。 */
  const wornSlots = wornSlotsOf(viewer);
  /** 这一按会推谁：`lanes` 下可能好几个，名字按我的视角写在 `describeStep` 里。 */
  const stepView = describeStep(
    round?.nextActors,
    stage.actors,
    trueNames?.ofAnyActorLabel ?? null,
  );
  const selfActor = stage.actors.find((actor) => actor.self);
  const selfLabel = selfLabelOf(view);
  /** 现在是不是我的回合：换装草稿也只在轮到自己时才动。 */
  const myTurn = round?.nextActors.some((next) => next.actorId === viewer.actorId) ?? false;
  /** 换装草稿有净变化：占唯一的非对话名额，与走/拾取互斥。 */
  const wearChanged = equipment?.changed === true;
  /** 卡与牌的定位：放在这一层是因为画布会随「舞台 ⇄ 世界地图」卸载。 */
  const stageLayout = useStageLayout(stage);
  /** 视口平移量，同理由这一层持有；换一间屋子才回中央。 */
  const stagePan = useStagePan(stage.id);
  /** 画布那块：拖出来的牌按它把屏幕坐标换成世界坐标。 */
  const surface = useRef<HTMLElement | null>(null);
  /** 桌上那张牌落在哪：有这一句、也摆过，才有位置。 */
  const announceAt = announced === null ? null : stageLayout.announce;
  const emanateAt = emanated === null ? null : stageLayout.emanate;
  /** 清单里没有 pickup 时不摆这张牌，也就写不出这条计划。它在桌上，所以从清单取面。 */
  const pickupCard = actionCardOf(actions, "pickup");
  /**
   * 换装的门：轮不到我、这一回合已定了要走、正在提交、内容没声明，都不许动穿戴。
   * 不是自己的回合时这一屏一律只读，那也不是错误，所以只写在提示上，不弹红字。
   *
   * 能力门读服务端给的可用动作清单——没声明换装的角色不该拖得动；
   * 只按道具大类猜「能穿」，就会给出一个必然被拒的入口：大类在，授权不在。
   * 走/拾取与换装草稿互斥：两者争唯一的非对话名额。
   */
  const offTurnNote = myTurn ? null : "还没轮到你：这一屏此刻只读";
  const wearBlocked =
    equipment === undefined ||
    offTurnNote !== null ||
    plannedMove !== null ||
    plannedPickup !== null ||
    equipment.pending ||
    equipment.allowed?.equip === false ||
    equipment.allowed?.unequip === false;
  /** 只有「内容没声明」值得念给玩家：没轮到自己、正在提交、这一回合已定了别的事都是常态。 */
  const wearNote =
    equipment !== undefined &&
    myTurn &&
    (equipment.allowed?.equip === false || equipment.allowed?.unequip === false)
      ? "这个角色不会换装：内容里没声明这个动作"
      : null;
  /** 卸下被挡住时的那一句：轮不到我优先，其次是内容没声明。已装备件的悬停提示与明细里的那颗键都读它。 */
  const wornReason = wearBlocked ? (offTurnNote ?? wearNote ?? "此刻不能换装") : null;
  /**
   * 写一句对话的门：不在自己的回合或正在提交，都不许写。
   * 宣告、发出、说话、耳语都占对话额度，共用同一份写入门禁，也都不与走、拾取互斥。
   */
  const writeBlocked = offTurnNote !== null || (play?.pending ?? false);
  const writeNote = !writeBlocked
    ? null
    : (offTurnNote ?? (play?.pending === true ? "正在提交这一回合" : "此刻不能写"));
  const announceBlocked = planAnnounce === undefined || writeBlocked;
  const announceNote = announceBlocked ? (writeNote ?? "此刻不能写") : null;
  const emanateBlocked = planEmanate === undefined || writeBlocked;
  const emanateNote = emanateBlocked ? (writeNote ?? "此刻不能写") : null;
  const dialogueBlocked = dialogues === undefined || writeBlocked;
  const dialogueNote = dialogueBlocked ? (writeNote ?? "此刻不能写") : null;

  const seat = useSeatDrag({
    deck,
    blocked: wearBlocked,
    pinned: pinnedIds,
    pickup: {
      blocked:
        planPickup === undefined ||
        pickupCard === null ||
        offTurnNote !== null ||
        plannedMove !== null ||
        wearChanged ||
        (play?.pending ?? false),
      onPlan: (target) => planPickup?.(target),
    },
    onCover: {
      onUnplan: () => planPickup?.(null),
      onReplan: (target) => planPickup?.(target),
    },
    announce: {
      blocked: announceBlocked,
      placed: announceAt !== null,
      message: announced?.message ?? "",
      onPlace: placeAnnounce,
      onMove: moveAnnounce,
      onWithdraw: withdrawAnnounce,
    },
    emanate: {
      blocked: emanateBlocked,
      placed: emanateAt !== null,
      message: emanated?.message ?? "",
      onPlace: placeEmanate,
      onMove: moveEmanate,
      onWithdraw: withdrawEmanate,
    },
    dialogue: {
      blocked: dialogueBlocked,
      onPlan: planDialogueAt,
      onRetarget: retargetDialogue,
      onWithdraw: withdrawDialogue,
    },
    onEquip: (item) => void equipItem(item),
    onUnequip: (item) => void unequipItem(item),
  });

  /**
   * 这一行此刻接得住这一拖：身上的一件、桌上那张宣告、那一摞对话都拖得回来。
   * 得在松手之前说，所以按「拖着什么」点亮，不按 `over`。
   */
  const receivingHand =
    seat.wornCard !== null ||
    seat.announceMessage !== null ||
    seat.emanateMessage !== null ||
    seat.dialogueCard !== null;

  /** 直接认知不占回合，什么时候都可以写。 */
  const renameBlocked = null;

  const plan = describePlan(draft, { wearChanged, trueStageNameOf });
  const moveBlocked =
    planMove === undefined ||
    offTurnNote !== null ||
    wearChanged ||
    plannedPickup !== null ||
    (play?.pending ?? false);
  /**
   * 运行键的字：「谁 + 做什么」，一次按下就是一步。
   *
   * 轮到我时写这一回合的草稿；否则写这一按会推的人（`lanes` 下可能好几个）。
   */
  const playParts = myTurn ? [selfLabel, ...plan.parts] : stepView.parts;
  const playHint = myTurn ? plan.hint : stepView.hint;
  /** 圆键的颜色：我的回合 / 推动下一位 / 行动轮没跑起来。 */
  const playTone = myTurn ? "mine" : stepView.idle ? "idle" : "next";

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  // 泡泡只跟「我」：旁人的变化走记录。
  const { bubbles, clear } = useAppearanceBubble(selfActor === undefined ? [] : [selfActor], {
    enabled: APPEARANCE_BUBBLE_ENABLED,
  });

  const displayRows = seat.handPreview ?? deck.rows;
  /** 当前这一行的牌：道具、动作牌与状态效果牌同一份行序，非道具牌只会出现在第一行。 */
  const handIds = displayRows[deck.activeRow] ?? [];
  const activeHandId = openedHandCardId(topSheet);

  const board = useRef<HTMLElement>(null);
  const placed = usePlacedBubbles(board, bubbles);

  /**
   * 穿上 / 脱下：交给服务器草稿并等预览。
   * 回合与能力门由 `wearBlocked` 挡在前面。
   */
  async function equipItem(item: Item) {
    if (item.wearableSlot === undefined) {
      return;
    }
    // 同槽换下来的那件回到手牌行末，跟「卸下」一样滚过去。
    const slot = item.wearableSlot.key;
    const replaced = viewer.items.find((entry) => entry.wornSlot?.key === slot) ?? null;
    const done = await submit(() => equipment?.onEquip(item.itemSeq));
    if (!done || replaced === null) {
      return;
    }
    deck.setActiveRow(0);
    reveal(replaced.name);
  }

  /** 屏幕点换成画布坐标；画布还没挂上就是 `null`。 */
  function canvasPointAt(point: StagePoint): StagePoint | null {
    const frame = surface.current?.getBoundingClientRect();
    return frame === null || frame === undefined ? null : worldPointAt(frame, stagePan.pan, point);
  }

  /** 放下宣告：牌落在松手那一点（不吸附、不找空位），面板跟着打开。 */
  function placeAnnounce(point: StagePoint) {
    const at = canvasPointAt(point);
    if (at === null || announceBlocked) {
      return;
    }
    if (announced === null) {
      planAnnounce?.("");
    }
    stageLayout.placeAnnounce(at);
    openLayer({ kind: "announce" });
  }

  /** 桌上那张被拖到别处：只换位置。 */
  function moveAnnounce(point: StagePoint) {
    const at = canvasPointAt(point);
    if (at !== null) {
      stageLayout.placeAnnounce(at);
    }
  }

  /** 拖回手牌：草稿与位置一起收走。 */
  function withdrawAnnounce() {
    planAnnounce?.(null);
    stageLayout.unplaceAnnounce();
  }

  function placeEmanate(point: StagePoint) {
    const at = canvasPointAt(point);
    if (at === null || emanateBlocked) {
      return;
    }
    if (emanated === null) {
      planEmanate?.("");
    }
    stageLayout.placeEmanate(at);
    openLayer({ kind: "emanate" });
  }

  function moveEmanate(point: StagePoint) {
    const at = canvasPointAt(point);
    if (at !== null) {
      stageLayout.placeEmanate(at);
    }
  }

  function withdrawEmanate() {
    planEmanate?.(null);
    stageLayout.unplaceEmanate();
  }

  /** 落到某个人身上：写这一条并接着写那一句；已经写过的留着，只换目标。 */
  function planDialogueAt(kind: DialogueKind, targetSignatureSeq: number) {
    const written = plannedDialogues.find((entry) => entry.kind === kind)?.message ?? "";
    dialogues?.plan({ kind, targetSignatureSeq, message: written });
    openLayer({ kind: "dialogue", dialogueKind: kind });
  }

  /**
   * 名单与那一摞是同一件东西：那个人身上的草稿没了（撤走 / 全换到别人身上），
   * 名单也就没有内容，跟着关掉。
   */
  useEffect(() => {
    if (topSheet?.kind !== "dialogues") {
      return;
    }
    if (plannedDialogues.some((entry) => entry.targetSignatureSeq === topSheet.target)) {
      return;
    }
    close();
  }, [topSheet, plannedDialogues, close]);

  /** 点开一个人身上的草稿：一条就直接是那一句，两条先看名单。 */
  function openDialoguesOf(actor: StageActor) {
    const mine = plannedDialogues.filter(
      (entry) => entry.targetSignatureSeq === actor.signatureSeq,
    );
    const only = mine[0];
    if (only === undefined) {
      return;
    }
    if (mine.length === 1) {
      openLayer({ kind: "dialogue", dialogueKind: only.kind });
      return;
    }
    openLayer({ kind: "dialogues", target: actor.signatureSeq });
  }

  /** 草稿被拖到别人身上：整摞一起换，单条只换那一条。 */
  function retargetDialogue(drag: DialogueDrag, to: number) {
    if (drag.kind === undefined) {
      dialogues?.retarget(drag.from, to);
      return;
    }
    const written = plannedDialogues.find((entry) => entry.kind === drag.kind)?.message ?? "";
    dialogues?.plan({ kind: drag.kind, targetSignatureSeq: to, message: written });
  }

  /** 拖回手牌：整摞一起撤，单条只撤那一条。 */
  function withdrawDialogue(drag: DialogueDrag) {
    if (drag.kind === undefined) {
      dialogues?.unplanAt(drag.from);
      return;
    }
    dialogues?.unplan(drag.kind);
  }

  /** 画布上松手：先落位；自己的卡嵌进通着的卡槽才写计划，落到空地则收回。 */
  function dropCard(actorId: string, point: StagePoint, passage: PassageHit | null) {
    stageLayout.move(actorId, point);
    if (planMove === undefined || actorId !== viewer.actorId) {
      return;
    }
    if (passage === null) {
      if (plannedMove !== null) {
        planMove(null);
      }
      return;
    }
    if (moveBlocked) {
      return;
    }
    if (plannedMove?.stageId !== passage.stageId) {
      // 计划写的是目的地。
      planMove({
        gateKey: passage.gateKey,
        stageId: passage.stageId,
        gateName: passage.gateName,
        name: passage.name,
        stageSeq: passage.stageSeq,
        displayLabel: passage.displayLabel,
      });
    }
  }

  /** 脱下：拖回手牌与明细里的「卸下」都走这里；拨回第一行并滚到它。 */
  async function unequipItem(item: Item) {
    const done = await submit(() => equipment?.onUnequip(item.itemSeq));
    if (!done) {
      return;
    }
    deck.setActiveRow(0);
    reveal(item.name);
  }

  /** 一次草稿命令；失败由外层写进 `equipment.error`。 */
  async function submit(run: () => void | Promise<void>): Promise<boolean> {
    try {
      await run();
      return true;
    } catch {
      return false;
    }
  }

  /** 一按播放：把这一回合推下去；提交形状由 `useTurnPlay` 决定。 */
  function step() {
    clear();
    play?.onStep();
  }

  /** 菜单是选择器：选一项就把它换成那一项，关掉那一层回到棋盘。 */
  function chooseFromMenu(choice: MenuChoice) {
    replaceWith(MENU_SHEETS[choice]);
  }

  /**
   * 同层详情不是模态：点在面板外面，就等于点到了牌桌。这一下先把详情收掉，
   * 再让同一个事件落到地图/按钮上，不留下「地图动了、详情还挂着」的半截状态。
   *
   * 手牌卡例外：点另一张是切换详情，从手牌往立绘区拖也不能先把手牌层关掉。
   */
  function closeHandDetailOutside(event: React.PointerEvent<HTMLElement>) {
    if (!layerDetailOpen) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (
      target.closest(
        ".actor-detail, .item-detail, .action-detail, .effect-detail, [data-hand-card]",
      )
    ) {
      return;
    }
    close();
  }

  /**
   * 画布上的牌：换掉正在看的那一块，不往上叠。
   *
   * 画布上点什么都只该看这一个——关掉它就回到画布，而不是退回上一个浮窗。
   */
  function openStageItemOnCanvas(container: PickupContainer, item: StageItem) {
    openLayer({
      kind: "item",
      name: item.name,
      from: "stage",
      containerKind: container.kind,
      containerKey: container.key,
    });
  }

  return (
    <main className="game" onPointerDownCapture={closeHandDetailOutside}>
      {/* 顶部的空栏：位置留给之后的阶段 / 读数（画布的工具在画布自己的角落里）。 */}
      <header className="game__top" />

      {/* 右下这一块：提交失败的那一句，或者外层给的事实提示。 */}
      <StageNotice
        notice={notice}
        equipment={equipment}
        selfSheetOpen={topSheet?.kind === "self"}
      />

      <DndContext
        sensors={seat.sensors}
        collisionDetection={seat.collisionDetection}
        {...seat.handlers}
      >
        <section className="board" aria-label="牌桌" ref={board}>
          {canvasView === "map" ? (
            <MapCanvas
              view={view}
              trueStageNameOf={trueStageNameOf}
              onOpenStage={() => setCanvasView("stage")}
              onOpenExit={(node) => open({ kind: "exit", node })}
            />
          ) : (
            <StageCanvas
              view={view}
              trueNames={trueNames}
              trueStageNameOf={trueStageNameOf}
              slots={stageLayout.slots}
              zoneSlots={stageLayout.zoneSlots}
              pan={stagePan}
              surfaceRef={surface}
              dropReady={seat.dropReady}
              onMoveActor={dropCard}
              onMoveZone={stageLayout.moveZone}
              worn={wornSlots}
              fullInfo={npcFullInfo}
              onOpenStage={() => openLayer({ kind: "stage" })}
              onOpenZone={(zone) => openLayer({ kind: "zone", zone })}
              onOpenGate={(gate: Gate) => openLayer({ kind: "gate", gate })}
              onOpenItem={openStageItemOnCanvas}
              onOpenSelf={() => openLayer({ kind: "self" })}
              onOpenNpc={(actor) => openLayer({ kind: "npc", actorId: actor.actorId })}
              moveAllowed={!moveBlocked}
              planned={plannedMove}
              pickup={{
                planned: plannedPickup,
                card: pickupCard,
                onOpen: () => {
                  if (pickupCard !== null) {
                    openHandCard(pickupCard);
                  }
                },
              }}
              announce={
                announceAt === null ? null : { at: announceAt, message: announced?.message ?? "" }
              }
              onOpenAnnounce={() => openLayer({ kind: "announce" })}
              emanate={
                emanateAt === null ? null : { at: emanateAt, message: emanated?.message ?? "" }
              }
              onOpenEmanate={() => openLayer({ kind: "emanate" })}
              dialogues={plannedDialogues}
              onOpenDialogues={openDialoguesOf}
            />
          )}

          {/* 左上角复位：视口、角色卡与区域的排布、未提交的草稿一起回到初始。 */}
          {canvasView === "map" ? null : (
            <button
              type="button"
              className="canvas-reset"
              aria-label="复位（放弃未提交的草稿）"
              title="回到初始：视图、角色卡与区域的排布、这一回合还没交出去的草稿"
              onClick={() => {
                stagePan.recenter();
                stageLayout.reset();
                discardDraft?.();
              }}
            >
              <RotateCcw className="canvas-reset__icon" aria-hidden="true" strokeWidth={1.75} />
            </button>
          )}

          {/* 右上角：回合顺位投影 + 舞台 ⇄ 世界地图。钉在画布上，不随世界平移。 */}
          <div className="canvas-tools">
            {canvasView === "stage" || showTurnOrderProjectionOnMap ? (
              <button
                type="button"
                className="canvas-switch"
                onClick={() =>
                  open({
                    kind: "turnOrderProjection",
                    surface: canvasView === "map" ? "world" : "stage",
                  })
                }
              >
                回合顺位
              </button>
            ) : null}
            <button
              type="button"
              className="canvas-switch"
              aria-pressed={canvasView === "map"}
              onClick={() => setCanvasView(canvasView === "map" ? "stage" : "map")}
            >
              {canvasView === "map" ? "回到舞台" : "世界地图"}
            </button>
          </div>

          {/* 画布到此为止：下面这条操作带是另一层，手牌跨在交界上。 */}
          <div className="board__dock" />

          {/* 手牌：当前行（只有未装备的道具），按行序横向滚动。 */}
          <div className="board__seats">
            <HandRow
              rowRef={seatRow}
              ids={handIds}
              cardsById={cards.byId}
              ghost={seat.dragCard}
              activeId={activeHandId}
              dragSize={seat.dragSize}
              receiving={receivingHand}
              onOpenCard={openHandCard}
            />

            {/* 右下角控制区：牌库入口 + 三个手牌行 + 运行键，同一块地方。 */}
            <SeatConsole
              rows={displayRows}
              activeRow={deck.activeRow}
              onOpenDeck={() => open({ kind: "deck" })}
              onSelectRow={deck.setActiveRow}
              play={
                play === undefined ? null : (
                  <PlayKey
                    tone={playTone}
                    parts={playParts}
                    title={playHint}
                    pending={play.pending}
                    onPress={step}
                  />
                )
              }
            />
          </div>

          <StageBubbles placed={placed} onClear={clear} />

          <StageSheets
            sheets={sheets}
            view={view}
            round={round}
            equipment={equipment}
            deck={deck}
            cards={cards.byId}
            actions={actions}
            wear={{
              pending: wearChanged,
              blocked: wearBlocked,
              wornReason,
              renameBlocked,
            }}
            dragCard={seat.dragCard}
            onOpen={open}
            onClose={close}
            onChooseMenu={chooseFromMenu}
            onUnequip={(item) => void unequipItem(item)}
            pickup={{
              planned: plannedPickup,
              onUnplan: planPickup === undefined ? undefined : () => planPickup(null),
            }}
            dialogues={{
              planned: plannedDialogues,
              blockedReason: dialogueNote,
              onConfirm: (dialogue) => dialogues?.plan(dialogue),
            }}
            announce={{
              message: announced?.message ?? "",
              blockedReason: announceNote,
              onConfirm: (message) => planAnnounce?.(message),
            }}
            emanate={{
              message: emanated?.message ?? "",
              blockedReason: emanateNote,
              onConfirm: (message) => planEmanate?.(message),
            }}
            renderActions={renderActions}
            renderHistory={renderHistory}
            renderSaves={renderSaves}
            addIdentity={addIdentity}
            trueNames={trueNames}
            stageTrueNameOf={trueStageNameOf}
            npcFullInfo={npcFullInfo}
          />
        </section>

        <DragOverlay dropAnimation={null}>{seat.preview()}</DragOverlay>
      </DndContext>

      {eventsSuspended ? null : <EventDialogHost queue={eventQueue} />}

      <StageEdgeTabs
        unread={unread}
        onOpenMenu={() => open({ kind: "menu" })}
        onOpenHistory={() => {
          markRead();
          open({ kind: "history" });
        }}
      />
    </main>
  );
}

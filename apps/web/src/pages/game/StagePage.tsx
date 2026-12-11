import { DndContext, DragOverlay } from "@dnd-kit/core";
import { RotateCcw } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { GameView } from "../../features/games/useGameView";
import { trueNamesIn } from "../../features/games/useStageRoster";
import { describeStep } from "../../features/turns/stepWords";
import {
  EMPTY_DRAFT,
  plannedAnnounceOf,
  plannedMoveOf,
  plannedPickupOf,
} from "../../features/turns/turnDraft";
import { describePlan, type TurnMode } from "../../features/turns/turnPlan";
import { type ActionCard, cardsOf } from "./deck/card";
import HandRow from "./deck/HandRow";
import { useDeck } from "./deck/useDeck";
import { useRevealCard } from "./deck/useRevealCard";
import { useUnreadMessages } from "./history/useUnreadMessages";
import MapCanvas from "./map/MapCanvas";
import PlayKey from "./PlayKey";
import SeatConsole from "./SeatConsole";
import { StageEdgeTabs, StageNotice } from "./StageChrome";
import type { MenuChoice } from "./sheets/MenuDialog";
import StageSheets from "./sheets/StageSheets";
import { MENU_SHEETS, openedHandCardId, useSheets } from "./sheets/useSheets";
import StageBubbles from "./stage/StageBubbles";
import StageCanvas from "./stage/StageCanvas";
import { type PassageHit, type StagePoint, worldPointAt } from "./stage/stageView";
import { useAppearanceBubble } from "./stage/useAppearanceBubble";
import { useStagePan } from "./stage/useCanvasPan";
import { usePlacedBubbles } from "./stage/usePlacedBubbles";
import { useSeatDrag } from "./stage/useSeatDrag";
import { useStageLayout } from "./stage/useStageLayout";
import type { StagePageProps } from "./stagePageProps";

type Item = GameView["viewer"]["items"][number];
type Anchor = GameView["stage"]["anchors"][number];

/**
 * 换装后自动弹泡泡：目前关着，机制在（`useAppearanceBubble` + `StageBubbles`）。
 * 要恢复就改成 true，别删那两处。
 */
const APPEARANCE_BUBBLE_ENABLED = false;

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
  notice,
  order,
  play,
  equipment,
  actions,
  draft = EMPTY_DRAFT,
  planMove,
  planPickup,
  planAnnounce,
  addIdentity,
  discardDraft,
  roster,
  revealNames = false,
  npcFullInfo = false,
  showOrderProjectionOnMap = false,
}: StagePageProps) {
  const trueNames = useMemo(
    () => (revealNames ? trueNamesIn(roster, view.stage.id) : null),
    [revealNames, roster, view.stage.id],
  );
  const { sheets, topSheet, layerDetailOpen, open, close, replaceWith, openLayer, openHandCard } =
    useSheets();
  /** 画布槽位现在画哪一张：舞台或世界地图。 */
  const [canvasView, setCanvasView] = useState<"stage" | "map">("stage");
  const { stage } = view;
  const viewer = view.viewer;
  const cards = useMemo(() => cardsOf(viewer.items, actions), [viewer.items, actions]);
  // 动作牌也进整理，但只能待在第一行：钉住的 id 交给 `useDeck`。
  const deck = useDeck(cards.all, cards.pinned);
  const pinnedIds = useMemo(() => new Set(cards.pinned), [cards]);
  const { seatRow, reveal } = useRevealCard(deck.rows);
  /** 主角卡上的三个槽图标：穿着就亮。 */
  const wornSlots = viewer.equipmentSlots.map((slot) => ({
    key: slot.key,
    label: slot.label,
    equipped: viewer.items.some((item) => item.wornSlot?.key === slot.key),
  }));
  /** 这一按会推谁：`lanes` 下可能好几个，名字按我的视角写在 `describeStep` 里。 */
  const stepView = describeStep(order?.nextActors, stage.actors, trueNames?.ofAnyActor ?? null);
  /** 现在是不是我的回合：换装只在轮到自己时才落账（它不烧回合，但仍是这一回合的事）。 */
  const myTurn = order?.nextActors.some((next) => next.actorId === viewer.actorId) ?? false;
  /**
   * 这一身改过、外观还欠一次重算：这个回合能做的只剩「更新外观」（空过）。
   *
   * 编辑本身不受影响——可以接着拨，反正外观只在交出去那一下重算；别的行动由服务端挡住。
   */
  const wearsPending = viewer.appearanceStale;
  /** 这一下圆键是不是「交出去」：只有轮到自己、且这一身还欠外观时才是。 */
  const wearSubmit = wearsPending && myTurn;
  /** 这一回合打算走的那一趟：它与拾取、换装互斥，非对话动作只有一格。 */
  const plannedMove = plannedMoveOf(draft);
  /** 这一回合打算拾起的那一件：同一格，与走互斥。 */
  const plannedPickup = plannedPickupOf(draft);
  /** 这一回合要公开说的那一句：放下还没写就是空串。 */
  const announced = plannedAnnounceOf(draft);
  /** 卡与牌的定位：放在这一层是因为画布会随「舞台 ⇄ 世界地图」卸载。 */
  const stageLayout = useStageLayout(stage);
  /** 视口平移量，同理由这一层持有；换一间屋子才回中央。 */
  const stagePan = useStagePan(stage.id);
  /** 画布那块：拖出来的牌按它把屏幕坐标换成世界坐标。 */
  const surface = useRef<HTMLElement | null>(null);
  /** 桌上那张牌落在哪：有这一句、也摆过，才有位置。 */
  const announceAt = announced === null ? null : stageLayout.announce;
  /** 清单里没有 pickup 时不摆这张牌，也就写不出这条计划。 */
  const pickupCard = cards.actions.find((card) => card.action.kind === "pickup") ?? null;
  /** 清单里那张「宣告」：桌上那张牌的面与拖动时的浮层都读它。 */
  const announceCard: ActionCard | null =
    cards.actions.find((card) => card.action.kind === "announce") ?? null;
  /**
   * 换装的门：轮不到我、这一回合已定了要走、正在提交、内容没声明，都不许动穿戴。
   * 不是自己的回合时这一屏一律只读，那也不是错误，所以只写在提示上，不弹红字。
   *
   * 能力门读服务端给的可用动作清单——没声明换装的角色不该拖得动；
   * 只按道具大类猜「能穿」，就会给出一个必然被拒的入口：大类在，授权不在。
   * 走动门是客户端的取舍：服务端允许「攒着走」时改穿戴，但那一改就会把这一回合压成
   * 更新外观（脏位一立，动作全被挡）。所以先定下走这一趟，就不许再动穿戴。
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
   * 放下宣告的门：与换装同一套（不是自己的回合、正在提交、这一身还欠外观）。
   * 不与走、拾取互斥——它占的是对话额度，两者可以同车。
   */
  const announceBlocked =
    planAnnounce === undefined || offTurnNote !== null || wearSubmit || (play?.pending ?? false);
  const announceNote = !announceBlocked
    ? null
    : (offTurnNote ??
      (wearSubmit
        ? "这一身还没交出去：这一回合只能更新外观"
        : play?.pending === true
          ? "正在提交这一回合"
          : "此刻不能写"));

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
        wearSubmit ||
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
      card: announceCard,
      onPlace: placeAnnounce,
      onMove: moveAnnounce,
      onWithdraw: withdrawAnnounce,
    },
    onEquip: (item) => void equipItem(item),
    onUnequip: (item) => void unequipItem(item),
  });

  /** 改名也是这一回合的行动：同样等轮到自己。 */
  const renameBlocked = offTurnNote;

  /** 欠外观时这一回合只能交 `wait`（服务端同一扇门）；模式读投影，不在这里猜。 */
  const mode: TurnMode = wearsPending ? "wearOnly" : "free";
  const plan = describePlan(draft, mode);
  const moveBlocked =
    planMove === undefined ||
    offTurnNote !== null ||
    wearSubmit ||
    plannedPickup !== null ||
    (play?.pending ?? false);
  /**
   * 运行键的字：「谁 + 做什么」，一次按下就是一步。
   *
   * 轮到我时写这一回合的草稿；否则写这一按会推的人（`lanes` 下可能好几个）。
   */
  const playParts = myTurn ? [viewer.name, ...plan.parts] : stepView.parts;
  const playHint = myTurn ? plan.hint : stepView.hint;
  /** 圆键的颜色：我的回合 / 推动下一位 / 顺位没跑起来。 */
  const playTone = myTurn ? "mine" : stepView.idle ? "idle" : "next";

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  // 泡泡只跟「我」：旁人的变化走记录。
  const playerActor = stage.actors.find((actor) => actor.self);
  const { bubbles, clear } = useAppearanceBubble(playerActor === undefined ? [] : [playerActor], {
    enabled: APPEARANCE_BUBBLE_ENABLED,
  });

  const displayRows = seat.handPreview ?? deck.rows;
  /** 当前这一行的牌：道具与动作牌同一份行序，动作牌只会出现在第一行。 */
  const handIds = displayRows[deck.activeRow] ?? [];
  const activeHandId = openedHandCardId(topSheet);

  const board = useRef<HTMLElement>(null);
  const placed = usePlacedBubbles(board, bubbles);

  /**
   * 穿上 / 脱下：直接发出去，界面等真结果。
   *
   * 不在这里判回合与能力——`wearBlocked` 非空时按钮就禁着、拖拽也落不下来。
   */
  async function equipItem(item: Item) {
    if (item.wearableSlot === undefined) {
      return;
    }
    // 同槽换下来的那件回到手牌行末，跟「卸下」一样滚过去。
    const slot = item.wearableSlot.key;
    const replaced = viewer.items.find((entry) => entry.wornSlot?.key === slot) ?? null;
    const done = await submit(() => equipment?.onEquip(item.name));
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
        anchorKey: passage.anchorKey,
        stageId: passage.stageId,
        anchorLabel: passage.label,
        name: passage.name,
        ref: passage.ref,
      });
    }
  }

  /**
   * 脱下：拖回手牌松手，或者明细里那颗「卸下」——两条路都走到这里。
   * 把这一件拨回第一行手牌：它回到了手牌里，牌多时要滚过去才看得见。
   */
  async function unequipItem(item: Item) {
    const done = await submit(() => equipment?.onUnequip(item.name));
    if (!done) {
      return;
    }
    deck.setActiveRow(0);
    reveal(item.name);
  }

  /** 一次提交；失败不在这里说话，外层把服务端那一句放进 `equipment.error`。 */
  async function submit(run: () => void | Promise<void>): Promise<boolean> {
    try {
      await run();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 一按播放：有攒下的换装时，这一下就是「更新外观」——用掉这个回合，外观随之重算。
   *
   * 服务端按这条挡住别的行动（这一身还没交出去），所以这里只需要把玩家推下去。
   */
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
    if (target.closest(".actor-detail, .item-detail, .action-detail, [data-hand-card]")) {
      return;
    }
    close();
  }

  /**
   * 画布上的牌：换掉正在看的那一块，不往上叠。
   *
   * 画布上点什么都只该看这一个——关掉它就回到画布，而不是退回上一个浮窗。
   */
  function openAnchorItemOnCanvas(anchor: Anchor, item: Anchor["items"][number]) {
    openLayer({ kind: "item", name: item.name, from: "anchor", anchorKey: anchor.key });
  }

  return (
    <main className="game" onPointerDownCapture={closeHandDetailOutside}>
      {/* 顶部的空栏：位置留给之后的阶段 / 读数（画布的工具在画布自己的角落里）。 */}
      <header className="game__top" />

      {/* 右下这一块：提交失败的那一句，或者外层给的事实提示。 */}
      <StageNotice
        notice={notice}
        equipment={equipment}
        playerSheetOpen={topSheet?.kind === "player"}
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
              onOpenStage={() => setCanvasView("stage")}
              onOpenExit={(node) => open({ kind: "exit", node })}
            />
          ) : (
            <StageCanvas
              view={view}
              trueNames={trueNames}
              slots={stageLayout.slots}
              anchorSlots={stageLayout.anchorSlots}
              pan={stagePan}
              surfaceRef={surface}
              dropReady={seat.dropReady}
              onMoveActor={dropCard}
              onMoveAnchor={stageLayout.moveAnchor}
              worn={wornSlots}
              onOpenStage={() => openLayer({ kind: "stage" })}
              onOpenAnchor={(anchor) => openLayer({ kind: "anchor", anchor })}
              onOpenItem={openAnchorItemOnCanvas}
              onOpenPlayer={() => openLayer({ kind: "player" })}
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
                announceAt === null
                  ? null
                  : { at: announceAt, message: announced?.message ?? "", card: announceCard }
              }
              onOpenAnnounce={() => openLayer({ kind: "announce" })}
            />
          )}

          {/* 左上角复位：视口、角色卡与锚点的排布、未提交的草稿一起回到初始。 */}
          {canvasView === "map" ? null : (
            <button
              type="button"
              className="canvas-reset"
              aria-label="复位（放弃未提交的草稿）"
              title="回到初始：视图、角色卡与锚点的排布、这一回合还没交出去的草稿"
              onClick={() => {
                stagePan.recenter();
                stageLayout.reset();
                discardDraft?.();
              }}
            >
              <RotateCcw className="canvas-reset__icon" aria-hidden="true" strokeWidth={1.75} />
            </button>
          )}

          {/* 右上角：顺位投影 + 舞台 ⇄ 世界地图。钉在画布上，不随世界平移。 */}
          <div className="canvas-tools">
            {canvasView === "stage" || showOrderProjectionOnMap ? (
              <button
                type="button"
                className="canvas-switch"
                onClick={() =>
                  open({
                    kind: "orderProjection",
                    surface: canvasView === "map" ? "world" : "stage",
                  })
                }
              >
                行动顺位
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
              receivingWorn={seat.wornCard !== null}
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
            order={order}
            equipment={equipment}
            deck={deck}
            cards={cards.byId}
            actions={actions}
            wear={{
              pending: wearsPending,
              blocked: wearBlocked,
              blockNote: wearNote,
              wornReason,
              renameBlocked,
            }}
            dragCard={seat.dragCard}
            wornCard={seat.wornCard}
            onOpen={open}
            onClose={close}
            onChooseMenu={chooseFromMenu}
            onUnequip={(item) => void unequipItem(item)}
            pickup={{
              planned: plannedPickup,
              onUnplan: planPickup === undefined ? undefined : () => planPickup(null),
            }}
            announce={{
              message: announced?.message ?? "",
              blockedReason: announceNote,
              onConfirm: (message) => planAnnounce?.(message),
            }}
            renderActions={renderActions}
            renderHistory={renderHistory}
            addIdentity={addIdentity}
            trueNames={trueNames}
            npcFullInfo={npcFullInfo}
          />
        </section>

        <DragOverlay dropAnimation={null}>{seat.preview()}</DragOverlay>
      </DndContext>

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

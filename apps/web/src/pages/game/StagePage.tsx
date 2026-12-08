import {
  type CollisionDetection,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { RotateCcw } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ApiFailure } from "../../api/describeApiError";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameView } from "../../features/games/useGameView";
import { describeStepActors } from "../../features/turns/stepActors";
import { describeStep } from "../../features/turns/stepWords";
import {
  type DraftMove,
  EMPTY_DRAFT,
  plannedMoveOf,
  type TurnDraft,
} from "../../features/turns/turnDraft";
import { describePlan, type TurnMode } from "../../features/turns/turnPlan";
import Dialog from "./Dialog";
import DeckDialog from "./deck/DeckDialog";
import HandRow from "./deck/HandRow";
import { ItemCardFace } from "./deck/ItemCard";
import { useDeck } from "./deck/useDeck";
import { useHandDrag } from "./deck/useHandDrag";
import { useWornDrag } from "./deck/useWornDrag";
import { WornCardFace } from "./deck/WornCard";
import ItemDialog from "./ItemDialog";
import MenuDialog, { type MenuChoice } from "./MenuDialog";
import ExitPanel from "./map/ExitPanel";
import MapCanvas from "./map/MapCanvas";
import NpcActorDetail from "./NpcActorDetail";
import PlayerActorDetail from "./PlayerActorDetail";
import PlayKey from "./PlayKey";
import AnchorItemsPanel from "./panels/AnchorItemsPanel";
import AnchorPanel from "./panels/AnchorPanel";
import PeoplePanel from "./panels/PeoplePanel";
import StagePanel from "./panels/StagePanel";
import WorldPanel from "./panels/WorldPanel";
import RenameDialog from "./RenameDialog";
import SeatConsole from "./SeatConsole";
import SettingsDialog from "./SettingsDialog";
import StepActorsDialog from "./StepActorsDialog";
import { PLAYER_CARD_DROP_ID, playerCardUnder, STAGE_SURFACE_DROP_ID } from "./stage/dropIntent";
import StageBubbles from "./stage/StageBubbles";
import StageCanvas from "./stage/StageCanvas";
import type { PassageHit, StagePoint } from "./stage/stageView";
import { usePlacedBubbles } from "./stage/usePlacedBubbles";
import { useStageLayout } from "./stage/useStageLayout";
import { useAppearanceBubble } from "./useAppearanceBubble";
import { useStagePan } from "./useCanvasPan";
import { isLayerSheet, MENU_SHEETS, type Sheet, useSheets } from "./useSheets";
import { useUnreadMessages } from "./useUnreadMessages";

type Item = GameView["viewer"]["items"][number];
type Anchor = GameView["stage"]["anchors"][number];

/**
 * 换装后自动弹泡泡：目前关着，机制在（`useAppearanceBubble` + `StageBubbles`）。
 * 要恢复就改成 true，别删那两处。
 */
const APPEARANCE_BUBBLE_ENABLED = false;

type StagePageProps = {
  view: GameView;
  /** 「记录」的内容由外层注入；关闭动作由页面自己管，所以要带回 `onClose`。 */
  renderHistory: (args: { slug: string; onClose: () => void }) => ReactNode;
  /** 「可用动作」的内容由外层注入：页面只负责开与关，不在这里接提交。 */
  renderActions: (args: { onClose: () => void; actions?: ViewerAction[] }) => ReactNode;
  /** 顶上的一条提示；内容由外层决定，页面只留位置。 */
  notice?: ReactNode;
  /** 当前顺位：播放键的字与穿脱的锁定读它。 */
  order?: ActionOrder | null;
  /** 播放键：按一下走一个人；编排在容器里跑。 */
  play?: { pending: boolean; onStep: () => void };
  /** 换装：一次提交即落账，不烧回合；外观等「更新外观」那一次回合才重算。 */
  equipment?: {
    pending: boolean;
    /** 上一次提交失败的句子与类别：`rejected` 可点掉，`unavailable` 留到下次提交。 */
    error: ApiFailure | null;
    /** 收掉失败提示：错误挂在 mutation 上，页面只能请外层清。 */
    onDismissError: () => void;
    /** 能不能换装（读引擎的动作清单）；`undefined` = 清单还没到，不设门。 */
    allowed: { equip: boolean; unequip: boolean } | undefined;
    /** 穿上 / 脱下各是一次真实提交；失败要抛，理由落在面板里。 */
    onEquip: (itemName: string) => void | Promise<void>;
    onUnequip: (itemName: string) => void | Promise<void>;
  };
  /**
   * 这一回合攒下的整份草稿。页面只读它：键上的字与提交体都由 `describePlan` /
   * `toRequest` 算，与 `useTurnPlay` 读同一份，不在这里各推一遍。
   */
  draft?: TurnDraft;
  /** 拖进卡槽写一趟，拖到空地收回。 */
  planMove?: (target: DraftMove | null) => void;
  /** 记下或覆盖一个人的称呼；`target` 是地址，不是名字。 */
  addCognition?: (target: string, name: string) => void;
  /** 清掉这一回合还没交出去的草稿（移动与称呼）。「复位」用它。 */
  discardDraft?: () => void;
};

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
  draft = EMPTY_DRAFT,
  planMove,
  addCognition,
  discardDraft,
}: StagePageProps) {
  const { sheets, topSheet, layerDetailOpen, open, close, replaceWith, openLayer, openHandCard } =
    useSheets();
  /** 画布槽位现在画哪一张：舞台或世界地图。 */
  const [canvasView, setCanvasView] = useState<"stage" | "map">("stage");
  /** 刚回到手牌的那件：它落在行尾，牌多时得把这一行滚过去才看得见。 */
  const [revealCard, setRevealCard] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  /**
   * 落点优先级：玩家那张卡 → 行键 / 手牌行 → 画布底面。
   *
   * 那张卡排第一，命中按真实矩形算（dnd-kit 忽略 transform，会偏半张卡）；
   * 画布底面排最后，别处命中时它什么都不算。
   */
  const collisionDetection = useMemo<CollisionDetection>(
    () => (args) => {
      const container = playerCardUnder(args.droppableContainers, args.pointerCoordinates);
      const card =
        container === null
          ? undefined
          : { id: PLAYER_CARD_DROP_ID, data: { droppableContainer: container, value: 0 } };
      const hits = pointerWithin(args);
      const surface = hits.find((hit) => hit.id === STAGE_SURFACE_DROP_ID);
      const rest = hits.filter(
        (hit) => hit.id !== PLAYER_CARD_DROP_ID && hit.id !== STAGE_SURFACE_DROP_ID,
      );
      return [
        ...(card === undefined ? [] : [card]),
        ...rest,
        ...(surface === undefined ? [] : [surface]),
      ];
    },
    [],
  );
  const { stage } = view;
  const viewer = view.viewer;
  // 已装备的道具不进牌库/手牌：它们的明细在主角卡的「角色详情」里点开。
  const deckItems = useMemo(
    () => viewer.items.filter((item) => item.wornSlot === undefined),
    [viewer.items],
  );
  const deck = useDeck(deckItems);
  /** 主角卡上的三个槽图标：穿着就亮。 */
  const wornSlots = viewer.equipmentSlots.map((slot) => ({
    key: slot.key,
    label: slot.label,
    equipped: viewer.items.some((item) => item.wornSlot?.key === slot.key),
  }));
  /** 这一按会推谁：`lanes` 下可能好几个，名字按我的视角写在 `describeStep` 里。 */
  const stepView = describeStep(order?.nextActors, stage.actors);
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
  /** 这一回合打算走的那一趟：它与换装互斥，一次只做一件事。 */
  const plannedMove = plannedMoveOf(draft);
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
  const {
    dragCard,
    handPreview,
    dragSize,
    onDragStart: onHandDragStart,
    onDragOver,
    onDragMove,
    onDragEnd: onHandDragEnd,
    onDragCancel: onHandDragCancel,
  } = useHandDrag({ deck, blocked: wearBlocked, onEquip: (item) => void equipItem(item) });
  /**
   * 身上那一件的拖动：与手牌共用同一个 `DndContext`，但各记各的状态。
   * 两条路在 `onDragStart` 里按数据分岔，互相提前退出。
   */
  const {
    wornCard,
    onDragStart: onWornDragStart,
    onDragEnd: onWornDragEnd,
    onDragCancel: onWornDragCancel,
  } = useWornDrag({ blocked: wearBlocked, onUnequip: (item) => void unequipItem(item) });
  /** 此刻拖着的这张手牌能不能落到自己身上：能穿、且没被门禁挡住。 */
  const dropReady =
    dragCard?.item !== undefined && dragCard.item.wearableSlot !== undefined && !wearBlocked;

  /** 改名也是这一回合的行动：同样等轮到自己。 */
  const renameBlocked = offTurnNote;

  /** 欠外观时这一回合只能交 `wait`（服务端同一扇门）；模式读投影，不在这里猜。 */
  const mode: TurnMode = wearsPending ? "wearOnly" : "free";
  const plan = describePlan(draft, mode);
  const moveBlocked =
    planMove === undefined || offTurnNote !== null || wearSubmit || (play?.pending ?? false);
  /**
   * 运行键的字：「谁 + 做什么」，一次按下就是一步。
   *
   * 轮到我时写这一回合的草稿；否则写这一按会推的人（`lanes` 下可能好几个）。
   */
  const playParts = myTurn ? [viewer.name, ...plan.parts] : stepView.parts;
  const playHint = myTurn ? plan.hint : stepView.hint;
  /** 圆键的颜色：我的回合 / 推动下一位 / 顺位没跑起来。 */
  const playTone = myTurn ? "mine" : stepView.idle ? "idle" : "next";
  /** 角色详情开着时它已经在面板里说了，提示条不再重复。 */
  const equipmentFailure = equipment?.error ?? null;
  const showEquipmentError = equipmentFailure !== null && topSheet?.kind !== "player";
  useEffect(() => {
    if (revealCard === null) {
      return;
    }
    // 牌先落进行里（reconcile 在下一轮渲染）才滚得到；没落进去就等下一次。
    if (!deck.rows.some((row) => row.includes(revealCard))) {
      return;
    }
    const card = seatRow.current?.querySelector<HTMLElement>(
      `[data-hand-card="${CSS.escape(revealCard)}"]`,
    );
    if (card === null || card === undefined) {
      return;
    }
    if (typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
    setRevealCard(null);
  }, [revealCard, deck.rows]);

  /** 角色卡的位置。放在这一层是因为画布会随「舞台 ⇄ 世界地图」卸载。 */
  const stageLayout = useStageLayout(stage);
  /** 视口平移量，同理由这一层持有；换一间屋子才回中央。 */
  const stagePan = useStagePan(stage.id);

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  // 泡泡只跟「我」：旁人的变化走记录。
  const playerActor = stage.actors.find((actor) => actor.self);
  const { bubbles, clear } = useAppearanceBubble(playerActor === undefined ? [] : [playerActor], {
    enabled: APPEARANCE_BUBBLE_ENABLED,
  });

  const itemsByName = new Map(viewer.items.map((item) => [item.name, item]));
  const displayRows = handPreview ?? deck.rows;
  const handCards = displayRows[deck.activeRow] ?? [];
  /** 详情开着的那张手牌：它保持上移，直到换一张或关掉。 */
  const activeHandId =
    topSheet?.kind === "item" && topSheet.from === "hand" && handCards.includes(topSheet.name)
      ? topSheet.name
      : null;

  const board = useRef<HTMLElement>(null);
  const seatRow = useRef<HTMLUListElement>(null);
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
    setRevealCard(replaced.name);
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
    setRevealCard(item.name);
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

  /** 拖起来的那张卡的浮层：手牌与身上的一件各有各的脸，跟着指针走。 */
  function dragPreview(): ReactNode {
    if (wornCard !== null) {
      return (
        <div className="card card--worn worn-overlay">
          <WornCardFace item={wornCard} />
        </div>
      );
    }
    if (dragCard === null || dragCard.item === undefined) {
      return null;
    }
    return (
      <div className="card card--item hand-overlay" style={dragSize ?? undefined}>
        <ItemCardFace item={dragCard.item} />
      </div>
    );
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
    if (target.closest(".actor-detail, .item-detail, [data-hand-card]")) {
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

  /** 清单里点开一件：叠在清单上，关掉退回来还是清单。 */
  function openAnchorItemInList(anchor: Anchor, item: Anchor["items"][number]) {
    open({ kind: "item", name: item.name, from: "anchor", anchorKey: anchor.key });
  }

  function renderSheet(opened: Sheet) {
    switch (opened.kind) {
      case "player":
        return (
          <PlayerActorDetail
            view={view}
            activeItem={dragCard?.item ?? null}
            activeWorn={wornCard}
            pending={wearsPending}
            blocked={wearBlocked}
            blockNote={wearNote}
            wornReason={wornReason}
            error={equipmentFailure}
            // 身上的一件叠在角色详情上：关掉退回来还是这一层，不被顶掉。
            onOpenItem={(item) => open({ kind: "item", name: item.name, from: "worn" })}
            onClose={close}
          />
        );
      case "item": {
        // 穿脱之后这一件换了读数：浮窗按名字重读，手里不留旧快照。
        // 锚点上的那件不在背包里，按 (锚点, 名字) 回舞台上重读——拾走之后这里自然就没有了。
        const item =
          opened.from === "anchor"
            ? stage.anchors
                .find((entry) => entry.key === opened.anchorKey)
                ?.items.find((entry) => entry.name === opened.name)
            : viewer.items.find((entry) => entry.name === opened.name);
        if (item === undefined) {
          return null;
        }
        // 三处都是只读：手牌上是同层详情（拖动那条路还在），牌库与锚点上是宽详情。
        // 换装只在角色详情里做：手牌拖进立绘区是穿上，身上的卡拖回手牌是脱下。
        // 身上的那件多一颗「卸下」：拖动是鼠标与触屏的路，键盘只剩这一颗。
        return (
          <ItemDialog
            item={item}
            onClose={close}
            layer={opened.from !== "deck"}
            modal={opened.from === "deck"}
            unequip={
              item.wornSlot === undefined || equipment === undefined
                ? undefined
                : { blockedReason: wornReason, onPick: () => void unequipItem(item) }
            }
          />
        );
      }
      case "npc": {
        const actor = stage.actors.find((entry) => entry.actorId === opened.actorId);
        return actor === undefined ? null : (
          <NpcActorDetail
            actor={actor}
            renameBlocked={renameBlocked}
            onRename={() => open({ kind: "rename", actorId: actor.actorId })}
            onClose={close}
          />
        );
      }
      case "rename": {
        const actor = stage.actors.find((entry) => entry.actorId === opened.actorId);
        if (actor === undefined || addCognition === undefined) {
          return null;
        }
        return (
          <RenameDialog
            actor={actor}
            onSubmit={(name) => {
              addCognition(actor.token, name);
              close();
            }}
            onClose={close}
          />
        );
      }
      case "people":
        return (
          <Dialog title="相识" onClose={close}>
            <PeoplePanel view={view} />
          </Dialog>
        );
      case "stepActors":
        return (
          <StepActorsDialog
            actors={describeStepActors(order?.nextActors, stage.actors, {
              actorId: viewer.actorId,
              stageId: stage.id,
              stageName: stage.name,
            })}
            onClose={close}
          />
        );
      case "world":
        return (
          <Dialog title="基本世界信息" onClose={close}>
            <WorldPanel game={view.game} />
          </Dialog>
        );
      case "settings":
        return <SettingsDialog onClose={close} />;
      case "stage":
        return <StagePanel stage={view.stage} onClose={close} />;
      case "anchor":
        return <AnchorPanel anchor={opened.anchor} onClose={close} />;
      case "anchorItems":
        return (
          <AnchorItemsPanel
            anchor={opened.anchor}
            onOpenItem={openAnchorItemInList}
            onClose={close}
          />
        );
      case "exit":
        return (
          <Dialog title={opened.node.name ?? opened.node.ref} onClose={close}>
            <ExitPanel node={opened.node} currentId={view.stage.id} />
          </Dialog>
        );
      case "act":
        // 可用动作读的是服务端那份清单：换装提交之后它自己会跟着重读。
        return renderActions({ onClose: close });
      case "menu":
        return <MenuDialog view={view} onClose={close} onChoose={chooseFromMenu} />;
      case "deck":
        return (
          <DeckDialog
            view={view}
            rows={deck.rows}
            activeRow={deck.activeRow}
            onSelectRow={deck.setActiveRow}
            onReplace={deck.replace}
            onOpenItem={(name) => open({ kind: "item", name, from: "deck" })}
            onClose={close}
          />
        );
      case "history":
        return renderHistory({ slug: view.game.slug, onClose: close });
    }
  }

  return (
    <main className="game" onPointerDownCapture={closeHandDetailOutside}>
      {/* 顶部的空栏：位置留给之后的阶段 / 读数（画布的工具在画布自己的角落里）。 */}
      <header className="game__top" />

      {/* 右下这一块：提交失败的那一句，或者外层给的事实提示。 */}
      {notice === undefined && !showEquipmentError ? null : (
        <div className="game__notice">
          {showEquipmentError && equipmentFailure !== null ? (
            <p
              className={`game__notice-error${
                equipmentFailure.kind === "rejected" ? " game__notice-error--note" : ""
              }`}
              role="alert"
            >
              {equipmentFailure.message}
              {/* 规则拒绝可以收掉；设施故障不给收，重试才是出路。 */}
              {equipmentFailure.kind === "rejected" && equipment !== undefined ? (
                <button
                  type="button"
                  className="game__notice-dismiss"
                  aria-label="收掉这条提示"
                  title="收掉"
                  onClick={equipment.onDismissError}
                >
                  ×
                </button>
              ) : null}
            </p>
          ) : null}
          {notice}
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        // 两条拖动共用一个上下文：手牌与身上的一件各接各的，不认识的提前退出。
        onDragStart={(event) => {
          onHandDragStart(event);
          onWornDragStart(event);
        }}
        onDragOver={onDragOver}
        onDragMove={onDragMove}
        onDragEnd={(event) => {
          onHandDragEnd(event);
          onWornDragEnd(event);
        }}
        onDragCancel={() => {
          onHandDragCancel();
          onWornDragCancel();
        }}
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
              slots={stageLayout.slots}
              pan={stagePan}
              dropReady={dropReady}
              onMoveActor={dropCard}
              worn={wornSlots}
              onOpenStage={() => openLayer({ kind: "stage" })}
              onOpenAnchor={(anchor) => openLayer({ kind: "anchor", anchor })}
              onOpenItem={openAnchorItemOnCanvas}
              onOpenItems={(anchor) => openLayer({ kind: "anchorItems", anchor })}
              onOpenPlayer={() => openLayer({ kind: "player" })}
              onOpenNpc={(actor) => openLayer({ kind: "npc", actorId: actor.actorId })}
              moveAllowed={!moveBlocked}
              planned={plannedMove}
            />
          )}

          {/* 左上角复位：视口、角色卡排布与未提交的草稿一起回到初始。 */}
          {canvasView === "map" ? null : (
            <button
              type="button"
              className="canvas-reset"
              aria-label="复位（放弃未提交的草稿）"
              title="回到初始：视图、角色卡的排布与这一回合还没交出去的草稿"
              onClick={() => {
                stagePan.recenter();
                stageLayout.reset();
                discardDraft?.();
              }}
            >
              <RotateCcw className="canvas-reset__icon" aria-hidden="true" strokeWidth={1.75} />
            </button>
          )}

          {/* 右上角：舞台 ⇄ 世界地图。钉在画布上，不随世界平移。 */}
          <button
            type="button"
            className="canvas-switch"
            aria-pressed={canvasView === "map"}
            onClick={() => setCanvasView(canvasView === "map" ? "stage" : "map")}
          >
            {canvasView === "map" ? "回到舞台" : "世界地图"}
          </button>

          {/* 画布到此为止：下面这条操作带是另一层，手牌跨在交界上。 */}
          <div className="board__dock" />

          {/* 手牌：当前行（只有未装备的道具），按行序横向滚动。 */}
          <div className="board__seats">
            <HandRow
              rowRef={seatRow}
              cards={handCards}
              itemsByName={itemsByName}
              activeHandId={activeHandId}
              dragCard={dragCard}
              dragSize={dragSize}
              receivingWorn={wornCard !== null}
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
                  <div className="seat-console__play">
                    <button
                      type="button"
                      className="seat-console__who"
                      aria-label="即将行动"
                      onClick={() => open({ kind: "stepActors" })}
                    >
                      <span aria-hidden="true">⚑</span>
                    </button>
                    <PlayKey
                      tone={playTone}
                      parts={playParts}
                      title={playHint}
                      pending={play.pending}
                      onPress={step}
                    />
                  </div>
                )
              }
            />
          </div>

          <StageBubbles placed={placed} onClear={clear} />

          {sheets.map((sheet, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 栈只在栈尾进出，层数就是稳定的身份
            <Fragment key={`${index}-${sheet.kind}`}>
              {isLayerSheet(sheet) && index < sheets.length - 1 ? null : renderSheet(sheet)}
            </Fragment>
          ))}
        </section>

        <DragOverlay dropAnimation={null}>{dragPreview()}</DragOverlay>
      </DndContext>

      {/* 左右两条边缘键：菜单与记录都只占屏幕边上一条窄键，点开才是侧板。 */}
      <button
        type="button"
        className="edge-tab edge-tab--left"
        aria-label="菜单"
        onClick={() => open({ kind: "menu" })}
      >
        <span className="edge-tab__mark" aria-hidden="true">
          ☰
        </span>
        <span className="edge-tab__label" aria-hidden="true">
          菜单
        </span>
      </button>

      <button
        type="button"
        className="edge-tab edge-tab--right"
        aria-label={unread === 0 ? "记录" : `记录（${unread} 条未读）`}
        onClick={() => {
          markRead();
          open({ kind: "history" });
        }}
      >
        <span className="edge-tab__mark" aria-hidden="true">
          «
        </span>
        <span className="edge-tab__label" aria-hidden="true">
          记录
        </span>
        {unread === 0 ? null : (
          <span className="action__badge" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
    </main>
  );
}

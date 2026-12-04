import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { RotateCcw } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameView } from "../../features/games/useGameView";
import ActorDetail, { ACTOR_PORTRAIT_DROP_ID } from "./ActorDetail";
import Dialog from "./Dialog";
import DeckDialog from "./deck/DeckDialog";
import {
  type DeckRows,
  DRAG_PLACEHOLDER_ID,
  HAND_ROW_DROP_ID,
  HAND_ROW_DROP_PREFIX,
  insertionIndex,
  moveCard,
  sameRows,
} from "./deck/deck";
import HandCard from "./deck/HandCard";
import { ItemCardFace } from "./deck/ItemCard";
import { useDeck } from "./deck/useDeck";
import ItemDialog from "./ItemDialog";
import MenuDialog, { type MenuChoice } from "./MenuDialog";
import ExitPanel from "./map/ExitPanel";
import MapCanvas from "./map/MapCanvas";
import type { MapNode } from "./map/mapView";
import OtherActorDetail from "./OtherActorDetail";
import AnchorPanel from "./panels/AnchorPanel";
import PeoplePanel from "./panels/PeoplePanel";
import StagePanel from "./panels/StagePanel";
import SeatConsole from "./SeatConsole";
import StageCanvas from "./stage/StageCanvas";
import { useStageLayout } from "./stage/useStageLayout";
import { type StageBubble, useAppearanceBubble } from "./useAppearanceBubble";
import { useStagePan } from "./useCanvasPan";
import { useUnreadMessages } from "./useUnreadMessages";

/**
 * 打开的是哪一张浮窗。卡片、地图节点与左右两条边缘键共用这一个状态。
 *
 * 浮窗是栈：牌库里点一件东西，道具浮窗压在牌库上，关掉这一层退回去。
 */
type Sheet =
  // 角色详情：从舞台画布上自己那张卡打开，没有第二层入口，所以不带来源。
  | { kind: "me" }
  | { kind: "people" }
  | { kind: "act" }
  | { kind: "history" }
  | { kind: "stage" }
  | { kind: "menu" }
  | { kind: "deck" }
  | { kind: "exit"; node: MapNode }
  | { kind: "anchor"; anchor: GameView["stage"]["anchors"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  // `from` 决定它是模态（牌库里点开）还是同层详情（手牌上点开）。
  | { kind: "item"; name: string; from?: "hand" | "deck" }
  // 旁人的人物浮窗：卡片点开，内容只到投影为止（没有换装）。
  | { kind: "actor"; actorId: string };

type Item = GameView["viewer"]["items"][number];

/** 菜单里的选择落到哪一叠浮窗。 */
const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  act: { kind: "act" },
  people: { kind: "people" },
};

/** 泡泡与卡顶之间的那条缝。 */
const BUBBLE_GAP = 14;
/** 泡泡最窄到这里：比卡片宽一号，一句话才不至于挤成三行半。 */
const BUBBLE_MIN_WIDTH = 380;

/**
 * 外观变化后自动弹泡泡：先关掉触发，机制保留。
 *
 * hook、浮层、按卡片量位置、点击/播放收掉都还在；只是换装之后不再自己冒出来。
 * 要恢复时把这里改成 true——不要顺手删 hook 和那一层，之后还会用。
 */
const APPEARANCE_BUBBLE_ENABLED = false;

/** 量过位置的泡泡：`left` / `bottom` / `width` 都是牌桌内的像素，`tail` 是尾巴在泡泡里的横位。 */
type PlacedBubble = StageBubble & { left: number; bottom: number; width: number; tail: number };

type StagePageProps = {
  view: GameView;
  /**
   * 「记录」的内容由外层注入：页面不取数，mock 因此也能打开同一个浮窗。
   * 回调里要带上 `onClose`，关闭动作由页面自己管。
   */
  renderHistory: (args: { slug: string; onClose: () => void }) => ReactNode;
  /**
   * 「可用动作」浮窗：只显示此刻能用的动作清单，内容由外层注入。
   * 它是能力读数，不是行动入口——所以页面只负责开与关，不在这里接提交。
   * 清单要连服务端才拿得到；mock 传 fixture，同一个按钮照样点得开。
   */
  renderActions: (args: { onClose: () => void; actions?: ViewerAction[] }) => ReactNode;
  /** 顶上的一条提示（例如「这一局有回合在跑」）；内容由外层决定，页面只留位置。 */
  notice?: ReactNode;
  /**
   * 当前顺位：播放键的字与穿脱的锁定读它。
   *
   * 手牌已经不再按在场角色排序——「轮到谁」只看播放键（播放 / 行动 / 空过）。
   */
  order?: ActionOrder | null;
  /** 播放键：按一下走一个人。编排在容器里跑，页面只画一颗键。 */
  play?: { pending: boolean; onStep: () => void };
  /**
   * 换装：一次点击就是一次真实提交（落账、属性、手牌都读服务端的真结果）。
   *
   * 它在玩家手里是**编辑**：落账但不烧回合，外观要等「更新外观」那一次回合才重算。
   */
  equipment?: {
    pending: boolean;
    error: string | null;
    /**
     * 这个角色能不能换装：读引擎那份可用动作清单里的 `equip` / `unequip`。
     *
     * `undefined` 表示清单还没到——不设这道门，让人照旧能提交，被拒时服务端那句落在原地。
     */
    allowed: { equip: boolean; unequip: boolean } | undefined;
    /** 穿上 / 脱下各是一次真实提交；失败要抛，理由落在面板里。 */
    onEquip: (itemName: string) => void | Promise<void>;
    onUnequip: (itemName: string) => void | Promise<void>;
  };
};

/**
 * 舞台页：一位观看者此刻所见的这一个舞台。只吃观看者投影，不取数、不读路由。
 *
 * 名字里的「舞台」就是契约里的 `ActorView.stage`：这一页回答「我在哪、看得见什么」，
 * 不是「这一局」的全部界面——配置、回放之类的局级页面将来是它的兄弟，不归它管。
 *
 * 顶部留一条空栏；核心是当前舞台的一张已知地图与一手牌：地图只画地方（当前舞台、出口、
 * 走过的舞台），手牌是当前行（主角 + 未装备道具）。左右两条边缘窄键各管一个侧板（菜单 /
 * 记录），右下角一块控制区：牌库入口 + 三个手牌行 + 运行键；点击主角卡展开同层的
 * 「角色详情」，手牌可以拖进右侧立绘区穿上。
 */
export default function StagePage({
  view,
  renderHistory,
  renderActions,
  notice,
  order,
  play,
  equipment,
}: StagePageProps) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  /** 中间这块画布现在画哪一张：舞台，还是世界地图。同一个槽位，右上角那颗键切。 */
  const [canvasView, setCanvasView] = useState<"stage" | "map">("stage");
  /** 播放键的按下反馈计数器：每点一下换一个 key，让那一圈涟漪重新跑一遍。 */
  const [pressTick, setPressTick] = useState(0);
  /** 此刻被拖起来的那张手牌；没有拖拽时为 null。 */
  const [dragCard, setDragCard] = useState<{ cardId: string; item?: Item } | null>(null);
  /** 拖动中的预览牌库：被拖的卡换成占位，松手才落到正式牌库。 */
  const [handPreview, setHandPreview] = useState<DeckRows | null>(null);
  /** 浮层与源卡同尺寸；按下时量一次。 */
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  /** 刚卸下的那件：它落在行尾，牌多时得把这一行滚过去才看得见。 */
  const [revealCard, setRevealCard] = useState<string | null>(null);
  const dragRect = useRef<{ left: number; width: number } | null>(null);
  const dragId = useRef<string | null>(null);
  const dragFromRow = useRef<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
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
  /** 这一刻该谁动手；空表示顺位没跑起来。 */
  const nowActorId = order?.nextActor?.actorId ?? null;
  /** 现在是不是我的回合：换装只在轮到自己时才落账（它不烧回合，但仍是这一轮的事）。 */
  const myTurn = nowActorId !== null && nowActorId === viewer.actorId;
  /**
   * 这一身改过、外观还欠一次重算：这个回合能做的只剩「更新外观」（空过）。
   *
   * 编辑本身不受影响——可以接着拨，反正外观只在交出去那一下重算；别的行动由服务端挡住。
   */
  const wearsPending = viewer.appearanceStale;
  /** 这一下圆键是不是「交出去」：只有轮到自己、且这一身还欠外观时才是。 */
  const wearSubmit = wearsPending && myTurn;
  /**
   * 换装的几道门：回合、有没有正在提交、内容里声明了没有。
   *
   * 能力门读服务端给的可用动作清单——没声明换装的角色不该拖得动；
   * 只按道具大类猜「能穿」，就会给出一个必然被拒的入口：大类在，授权不在。
   */
  const wearBlocked =
    equipment === undefined ||
    !myTurn ||
    equipment.pending ||
    equipment.allowed?.equip === false ||
    equipment.allowed?.unequip === false;
  /** 只有「内容没声明」值得念给玩家：没轮到自己、正在提交都是常态，不是错。 */
  const wearNote =
    equipment !== undefined &&
    myTurn &&
    (equipment.allowed?.equip === false || equipment.allowed?.unequip === false)
      ? "这个角色不会换装：内容里没声明这个动作"
      : null;

  /**
   * 播放键的字跟着「轮到谁」变。
   *
   * 同一颗键，两件事：轮到自己，按下去就是这一回合空过（不落动作，计数照加）；
   * 轮到别人，按下去是让他按自己的意思行动。顺位还没跑起来时不猜——写作「播放」。
   */
  const playLabel = wearSubmit
    ? "更新外观"
    : nowActorId === null
      ? "播放"
      : myTurn
        ? "空过"
        : "行动";
  const playHint = wearSubmit
    ? "这一身换上并结束本回合"
    : nowActorId === null
      ? undefined
      : myTurn
        ? "这一回合空过：不落动作，计数照加"
        : "让他按自己的意思行动";
  /** 右下角按钮的颜色只回答一件事：这一下是我的回合，还是推动下一位。 */
  const playTone = nowActorId === null ? "idle" : myTurn ? "mine" : "next";
  // 浮窗是栈：牌库里点道具会压在它上面，关掉这一层退回去一层。
  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));
  /**
   * 点一张手牌：打开它的详情；已经开着同层详情时**替换**栈顶，不叠一层。
   * 这样「上一张复位、这一张锁定」只由栈顶那一层决定。
   */
  function openHandCard(name: string) {
    const next: Sheet = { kind: "item", name, from: "hand" };
    setSheets((previous) => {
      const top = previous.at(-1);
      if (top?.kind === "item" && top.from === "hand" && top.name === name) {
        return previous;
      }
      if (
        top?.kind === "me" ||
        top?.kind === "actor" ||
        (top?.kind === "item" && top.from === "hand")
      ) {
        return [...previous.slice(0, -1), next];
      }
      return [...previous, next];
    });
  }
  const topSheet = sheets.at(-1);
  /** 同层详情（人物与手牌道具）都不是原生 dialog；ESC 由页面接，且只关栈顶这一层。 */
  const layerDetailOpen =
    topSheet?.kind === "me" ||
    topSheet?.kind === "actor" ||
    (topSheet?.kind === "item" && topSheet.from === "hand");
  useEffect(() => {
    if (!layerDetailOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      setSheets((previous) => previous.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layerDetailOpen]);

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

  /** 用一层替换当前这一层：菜单选项、地图上的节点都走这里（关掉这一层就回牌桌）。 */
  function replaceWith(next: Sheet) {
    setSheets((previous) => [...previous.slice(0, -1), next]);
  }

  /**
   * 角色卡的位置：初始排布 + 玩家拖过之后的覆盖。
   *
   * 它必须活在这一层：画布会随「舞台 ⇄ 世界地图」卸载，摆好的位置不能跟着没。
   */
  const stageLayout = useStageLayout(stage);
  /**
   * 视口的平移量：也在这一层。画布会随「舞台 ⇄ 世界地图」卸载，
   * 看一眼前面那张地图回来还该是老位置——换一间屋子才回到中央。
   */
  const stagePan = useStagePan(stage.id);

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  // 泡泡只跟「我」：它挂在舞台画布上自己那张卡上，旁人的变化走记录。
  const selfActor = stage.actors.find((actor) => actor.self);
  const { bubbles, clear } = useAppearanceBubble(selfActor === undefined ? [] : [selfActor], {
    enabled: APPEARANCE_BUBBLE_ENABLED,
  });

  const itemsByName = new Map(viewer.items.map((item) => [item.name, item]));
  const displayRows = handPreview ?? deck.rows;
  const handCards = displayRows[deck.activeRow] ?? [];
  /** 哪张手牌的详情正开着：它保持上移，直到换一张或关掉详情。 */
  const activeHandId =
    topSheet?.kind === "item" && topSheet.from === "hand" && handCards.includes(topSheet.name)
      ? topSheet.name
      : null;

  const board = useRef<HTMLElement>(null);
  const seatRow = useRef<HTMLUListElement>(null);
  const [placed, setPlaced] = useState<PlacedBubble[]>([]);

  /**
   * 泡泡在牌桌的上一层：位置按卡片量出来，所以它比卡片宽也不挤卡片。
   *
   * 量的是「卡片此刻在哪儿」——自己那张卡在舞台画布上，画布平移与窗口变化都要
   * 重新对位。量完写进状态，渲染只读结果。
   */
  useLayoutEffect(() => {
    const layer = board.current;
    if (layer === null) {
      return;
    }
    const place = () => {
      const bounds = layer.getBoundingClientRect();
      setPlaced(
        bubbles.flatMap((bubble) => {
          const card = layer.querySelector<HTMLElement>(`[data-actor-id="${bubble.actorId}"]`);
          if (card === null) {
            return [];
          }
          const rect = card.getBoundingClientRect();
          // 那张卡被滚出行外就不挂了：贴在边上说一句，指向的却不是它了。
          const visible = Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left);
          if (visible < rect.width / 2) {
            return [];
          }
          // 比卡片宽一号，但不出牌桌（量不到尺寸时——没有布局的环境——就用最窄那一档）。
          const width = Math.max(
            BUBBLE_MIN_WIDTH,
            Math.min(bounds.width - 16, Math.max(BUBBLE_MIN_WIDTH, rect.width * 2.2)),
          );
          const left = Math.max(8, Math.min(rect.left - bounds.left, bounds.width - width - 8));
          // 尾巴对着卡片中线：卡片靠边时贴住泡泡自己的边界，不跑到外面去。
          const tail = Math.min(
            width - 26,
            Math.max(26, rect.left + rect.width / 2 - bounds.left - left),
          );
          // 落在卡片行上方：底边贴着卡顶留一条缝，往上长。
          return [
            {
              ...bubble,
              left,
              width,
              tail,
              bottom: bounds.bottom - rect.top + BUBBLE_GAP,
            },
          ];
        }),
      );
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [bubbles]);

  /**
   * 穿上 / 脱下：直接发出去，界面等真结果。
   *
   * 不在这里判回合与能力——`wearBlocked` 非空时按钮就禁着、拖拽也落不下来。
   */
  async function equipItem(item: Item) {
    if (item.wearableSlot === undefined) {
      return;
    }
    await submit(() => equipment?.onEquip(item.name));
  }

  /** 脱下额外把这一件拨回第一行手牌：它回到了手牌里，牌多时要滚过去才看得见。 */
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
    setSheets((previous) => previous.slice(0, -1));
  }

  /** 丢掉这一次拖动的全部临时状态；正式牌库只有在松手时才动。 */
  function resetHandDrag() {
    setDragCard(null);
    setHandPreview(null);
    setDragSize(null);
    dragRect.current = null;
    dragId.current = null;
    dragFromRow.current = null;
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as { cardId?: string; item?: Item } | undefined;
    const cardId = data?.cardId;
    if (cardId === undefined) {
      return;
    }
    const fromRow = deck.rows.findIndex((row) => row.includes(cardId));
    if (fromRow === -1) {
      return;
    }
    dragId.current = cardId;
    dragFromRow.current = fromRow;
    // 源卡还在 DOM 里，直接量它；`active.rect` 在部分传感器下要到拖动开始后才填。
    const source = [...document.querySelectorAll<HTMLElement>("[data-hand-card]")].find(
      (element) => element.dataset.handCard === cardId,
    );
    const rect = source?.getBoundingClientRect() ?? event.active.rect.current.initial;
    // 源卡此刻可能正被悬浮/激活放大；浮层与占位要的是布局尺寸，不是放大后的包围盒，
    // 否则占位比别的卡大一圈，预览会跟着跳动。
    const layoutWidth = source?.offsetWidth ?? rect?.width ?? 0;
    const layoutHeight = source?.offsetHeight ?? rect?.height ?? 0;
    dragRect.current =
      rect === null
        ? null
        : { left: rect.left + (rect.width - layoutWidth) / 2, width: layoutWidth };
    setDragSize(rect === null ? null : { width: layoutWidth, height: layoutHeight });
    setDragCard({ cardId, item: data?.item });
    const fromIndex = deck.rows[fromRow]?.indexOf(cardId) ?? 0;
    // 手一按下，原位置就变成虚化占位；之后的移动只挪这个占位。
    const preview = deck.rows.map((row) => [...row]);
    preview[fromRow]?.splice(fromIndex, 1, DRAG_PLACEHOLDER_ID);
    setHandPreview(preview);
  }

  /**
   * 拖动中实时更新预览：行内按被拖卡中心落位；拖到右下的行键上，
   * 手牌会立刻切到那一行（让人看见牌去哪），占位先追加到行末。
   */
  function updateHandPreview(over: DragOverEvent["over"], delta: DragOverEvent["delta"]) {
    if (over === null) {
      return;
    }
    const overId = String(over.id);
    if (overId === DRAG_PLACEHOLDER_ID || overId === ACTOR_PORTRAIT_DROP_ID) {
      return;
    }
    let targetRow: number;
    let append: boolean;
    if (overId === HAND_ROW_DROP_ID) {
      targetRow = deck.activeRow;
      append = false;
    } else if (overId.startsWith(HAND_ROW_DROP_PREFIX)) {
      const row = Number(overId.slice(HAND_ROW_DROP_PREFIX.length));
      if (!Number.isInteger(row) || row < 0 || row >= deck.rows.length) {
        return;
      }
      targetRow = row;
      append = true;
    } else {
      return;
    }
    if (targetRow !== deck.activeRow) {
      deck.setActiveRow(targetRow);
    }
    setHandPreview((previous) => {
      if (previous === null) {
        return previous;
      }
      const ghostIndex = previous[targetRow]?.indexOf(DRAG_PLACEHOLDER_ID) ?? -1;
      let index = previous[targetRow]?.length ?? 0;
      const start = dragRect.current;
      if (!append && start !== null) {
        const rowElement = document.querySelector(".board__row");
        if (rowElement !== null) {
          // 占位自己没有 data 属性；源卡在预览第一帧还可能在，按 id 剔掉。
          const cards = [...rowElement.querySelectorAll<HTMLElement>("[data-hand-card]")].filter(
            (card) => card.dataset.handCard !== dragId.current,
          );
          const centers = cards.map((card) => {
            const rect = card.getBoundingClientRect();
            return rect.left + rect.width / 2;
          });
          const centerX = start.left + delta.x + start.width / 2;
          index = insertionIndex(centers, centerX, ghostIndex === -1 ? undefined : ghostIndex);
        }
      }
      // `insertionIndex` 给的是「拿掉占位之后」的下标；`moveCard` 要的是移动前的下标。
      const toIndex = ghostIndex !== -1 && ghostIndex < index ? index + 1 : index;
      const next = moveCard(previous, DRAG_PLACEHOLDER_ID, targetRow, toIndex);
      return sameRows(previous, next) ? previous : next;
    });
  }

  function handleDragOver(event: DragOverEvent) {
    updateHandPreview(event.over, event.delta);
  }

  function handleDragMove(event: DragMoveEvent) {
    updateHandPreview(event.over, event.delta);
  }

  function handleDragEnd(event: DragEndEvent) {
    const card = dragCard;
    const preview = handPreview;
    const fromRow = dragFromRow.current;
    resetHandDrag();
    if (card === null) {
      return;
    }
    const overId = event.over === null ? null : String(event.over.id);
    if (overId === null) {
      // 松在空处：这次拖动作废，手牌回到原来的行。
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      return;
    }
    if (overId === ACTOR_PORTRAIT_DROP_ID) {
      // 拖到角色身上不是整理：先回到源行，再把这一件真的穿上（落账，但不烧回合）。
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      const item = card.item;
      if (item === undefined || wearBlocked) {
        return;
      }
      void equipItem(item);
      return;
    }
    if (preview === null) {
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      return;
    }
    const row = preview.findIndex((names) => names.includes(DRAG_PLACEHOLDER_ID));
    const at = row === -1 ? -1 : (preview[row]?.indexOf(DRAG_PLACEHOLDER_ID) ?? -1);
    if (row === -1 || at === -1) {
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      return;
    }
    const next = preview.map((names) => [...names]);
    next[row]?.splice(at, 1, card.cardId);
    // 占位已经在最终位置：一次提交；手牌跟着落到那张卡所在的行。
    deck.replace(next);
    deck.setActiveRow(row);
  }

  function handleDragCancel() {
    const fromRow = dragFromRow.current;
    resetHandDrag();
    if (fromRow !== null) {
      deck.setActiveRow(fromRow);
    }
  }

  function renderSheet(opened: Sheet) {
    switch (opened.kind) {
      case "me":
        return (
          <ActorDetail
            view={view}
            activeItem={dragCard?.item ?? null}
            pending={wearsPending}
            blocked={wearBlocked}
            blockNote={wearNote}
            error={equipment?.error ?? null}
            onUnequip={unequipItem}
            onClose={close}
          />
        );
      case "item": {
        // 穿脱之后这一件换了读数：浮窗按名字重读，手里不留旧快照。
        const item = viewer.items.find((entry) => entry.name === opened.name);
        if (item === undefined) {
          return null;
        }
        // 两处都是只读：手牌上是同层详情（拖动那条路还在），牌库那层是浏览。
        // 换装只在舞台画布上自己那张卡里做，卸下也在那儿。
        return (
          <ItemDialog
            item={item}
            onClose={close}
            layer={opened.from === "hand"}
            modal={opened.from === "deck"}
          />
        );
      }
      case "actor": {
        const actor = stage.actors.find((entry) => entry.actorId === opened.actorId);
        return actor === undefined ? null : <OtherActorDetail actor={actor} onClose={close} />;
      }
      case "people":
        return (
          <Dialog title="相识" onClose={close} variant="gridfill">
            <PeoplePanel view={view} />
          </Dialog>
        );
      case "stage":
        return (
          <Dialog title={stage.name} onClose={close} variant="gridfill">
            <StagePanel view={view} />
          </Dialog>
        );
      case "anchor":
        return (
          <Dialog title={opened.anchor.label} onClose={close} variant="gridfill">
            <AnchorPanel anchor={opened.anchor} />
          </Dialog>
        );
      case "exit":
        return (
          <Dialog title={opened.node.name} onClose={close}>
            <ExitPanel node={opened.node} />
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

      {notice === undefined ? null : <div className="game__notice">{notice}</div>}

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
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
              onMoveActor={stageLayout.move}
              worn={wornSlots}
              onOpenStage={() => open({ kind: "stage" })}
              onOpenAnchor={(anchor) => open({ kind: "anchor", anchor })}
              onOpenSelf={() => open({ kind: "me" })}
              onOpenActor={(actor) => open({ kind: "actor", actorId: actor.actorId })}
            />
          )}

          {/*
           * 左上角那颗圆键：复位。看哪儿（平移量）与卡在哪儿（排布）一起拨回初始，
           * 和重进这一页看到的一样。没得拨的时候它禁着——不给点了没反应的键。
           */}
          {canvasView === "map" ? null : (
            <button
              type="button"
              className="canvas-reset"
              aria-label="复位"
              title="视图与角色卡的排布回到初始"
              disabled={stagePan.centered && !stageLayout.custom}
              onClick={() => {
                stagePan.recenter();
                stageLayout.reset();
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
                  <button
                    type="button"
                    className={`play-fab play-fab--${playTone}`}
                    disabled={play?.pending ?? false}
                    onClick={() => {
                      setPressTick((tick) => tick + 1);
                      step();
                    }}
                    title={playHint}
                  >
                    {pressTick === 0 ? null : (
                      <span key={pressTick} className="play-fab__ripple" aria-hidden="true" />
                    )}
                    <span className="play-fab__mark" aria-hidden="true">
                      ▶
                    </span>
                    <span className="play-fab__label">{playLabel}</span>
                  </button>
                )
              }
            />
          </div>

          {/*
           * 第二层：泡泡浮在牌桌之上，出现时它就是最高层。
           *
           * 位置由卡片量出来（见上面的 useLayoutEffect），所以它比卡片宽也不挤卡片；
           * 这一层盖住整片牌桌，下面那些卡与播放键在它在的时候点不动——点哪儿都只是收掉它。
           */}
          {placed.length === 0 ? null : (
            // biome-ignore lint/a11y/noStaticElementInteractions: 这一层是遮罩不是控件：键盘走里面那颗泡泡按钮，鼠标点哪儿都关。
            // biome-ignore lint/a11y/useKeyWithClickEvents: 同理，键盘的关闭由遮罩里的按钮承担。
            <div className="board__bubbles" aria-live="polite" onClick={clear}>
              {placed.map((bubble) => (
                <button
                  key={bubble.actorId}
                  type="button"
                  className="bubble"
                  data-actor-id={bubble.actorId}
                  onClick={clear}
                  style={{
                    left: bubble.left,
                    bottom: bubble.bottom,
                    width: bubble.width,
                    ["--bubble-tail" as string]: `${bubble.tail}px`,
                  }}
                >
                  <span className="bubble__text">
                    <span className="bubble__kind">[{bubble.kind}]</span>:{bubble.text}
                  </span>
                </button>
              ))}
            </div>
          )}

          {sheets.map((sheet, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 栈只在栈尾进出，层数就是稳定的身份
            <Fragment key={`${index}-${sheet.kind}`}>{renderSheet(sheet)}</Fragment>
          ))}
        </section>

        <DragOverlay dropAnimation={null}>
          {dragCard === null || dragCard.item === undefined ? null : (
            <div className="card card--item hand-overlay" style={dragSize ?? undefined}>
              <ItemCardFace item={dragCard.item} />
            </div>
          )}
        </DragOverlay>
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

/**
 * 手牌这一行：既是横向滚动的列表，也是拖拽落点。
 *
 * 落点必须在 `DndContext` 的子树里才能注册；所以它单独成组件，不放在页面本身。
 */
function HandRow({
  rowRef,
  cards,
  itemsByName,
  activeHandId,
  dragCard,
  dragSize,
  onOpenCard,
}: {
  rowRef: { current: HTMLUListElement | null };
  cards: readonly string[];
  itemsByName: Map<string, Item>;
  activeHandId: string | null;
  dragCard: { cardId: string; item?: Item } | null;
  dragSize: { width: number; height: number } | null;
  onOpenCard: (name: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: HAND_ROW_DROP_ID });
  /** 同一个 `<ul>` 既给泡泡量位置，也给 dnd 当落点。 */
  const setRef = (node: HTMLUListElement | null) => {
    rowRef.current = node;
    setNodeRef(node);
  };

  return (
    <ul className={`board__row${isOver ? " board__row--over" : ""}`} ref={setRef}>
      {cards.length === 0 ? (
        <li className="board__cell board__cell--empty">这一行还没有牌</li>
      ) : (
        cards.map((id) => {
          if (id === DRAG_PLACEHOLDER_ID) {
            return (
              <li key={id} className="board__cell">
                <div
                  className="card card--item hand-card hand-ghost"
                  aria-hidden="true"
                  style={dragSize ?? undefined}
                >
                  {dragCard?.item === undefined ? null : <ItemCardFace item={dragCard.item} />}
                </div>
              </li>
            );
          }
          const item = itemsByName.get(id);
          return item === undefined ? null : (
            <li key={id} className="board__cell">
              <HandCard
                cardId={id}
                item={item}
                label={`${item.kindLabel} ${item.name}`}
                active={activeHandId === id}
                onOpen={() => onOpenCard(id)}
              />
            </li>
          );
        })
      )}
    </ul>
  );
}

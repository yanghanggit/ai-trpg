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
import {
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeApiError } from "../../api/describeApiError";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { EquipmentPreview, EquipmentSlots } from "../../features/games/useEquipmentPreview";
import type { GameView } from "../../features/games/useGameView";
import CharacterDetail, { CHARACTER_PORTRAIT_DROP_ID } from "./CharacterDetail";
import Dialog from "./Dialog";
import DeckDialog from "./deck/DeckDialog";
import {
  type DeckRows,
  DRAG_PLACEHOLDER_ID,
  HAND_ROW_DROP_ID,
  HAND_ROW_DROP_PREFIX,
  insertionIndex,
  moveCard,
  SELF_CARD_ID,
  sameRows,
} from "./deck/deck";
import HandCard from "./deck/HandCard";
import { ItemCardFace } from "./deck/ItemCard";
import { SelfCardFace } from "./deck/SelfCard";
import SelfPanel from "./deck/SelfPanel";
import { useDeck } from "./deck/useDeck";
import ItemDialog from "./ItemDialog";
import MenuDialog, { type MenuChoice } from "./MenuDialog";
import ExitPanel from "./map/ExitPanel";
import MapCanvas from "./map/MapCanvas";
import type { MapNode } from "./map/mapView";
import AnchorPanel from "./panels/AnchorPanel";
import PeoplePanel from "./panels/PeoplePanel";
import PlacesPanel from "./panels/PlacesPanel";
import StagePanel from "./panels/StagePanel";
import { type StageBubble, useAppearanceBubble } from "./useAppearanceBubble";
import { useUnreadMessages } from "./useUnreadMessages";

/**
 * 打开的是哪一张浮窗。卡片、地图节点与左下面板共用这一个状态。
 *
 * 浮窗是栈：牌库里点一件东西，道具浮窗压在牌库上，关掉这一层退回去。
 */
type Sheet =
  // `from: "deck"` 时是压在牌库上的模态宽详情；手牌上的主角卡仍是同层详情。
  | { kind: "me"; from?: "hand" | "deck" }
  | { kind: "people" }
  | { kind: "places" }
  | { kind: "act" }
  | { kind: "history" }
  | { kind: "stage" }
  | { kind: "menu" }
  | { kind: "deck" }
  | { kind: "exit"; node: MapNode }
  | { kind: "anchor"; anchor: GameView["stage"]["anchors"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  // `from` 决定它是模态（牌库里点开）还是同层详情（手牌上点开）。
  | { kind: "item"; name: string; from?: "hand" | "deck" };

type Item = GameView["viewer"]["items"][number];

/** 菜单里的选择落到哪一叠浮窗。 */
const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  act: { kind: "act" },
  people: { kind: "people" },
  places: { kind: "places" },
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

/** 槽位索引：把投影里「穿着」读成槽 → 名字。 */
function slotsOf(items: readonly GameView["viewer"]["items"][number][]): EquipmentSlots {
  const slots: EquipmentSlots = {};
  for (const item of items) {
    const slot = item.wornSlot?.key;
    if (slot !== undefined) {
      slots[slot] = item.name;
    }
  }
  return slots;
}

/**
 * 草稿与当前穿戴的差异，压成一行给圆形键与角色详情用。
 *
 * 键上放不下长句，所以这里只写「槽位 动作」：`护甲 卸下`、`武器 换上撬弯的棺钉`。
 */
function draftHint(draft: EquipmentSlots, view: GameView): string {
  const current = slotsOf(view.viewer.items);
  return view.viewer.equipmentSlots
    .flatMap(({ key, label }) => {
      const from = current[key];
      const to = draft[key];
      if (from === to) {
        return [];
      }
      if (to === undefined) {
        return [`${label} 卸下`];
      }
      return [from === undefined ? `${label} 换上${to}` : `${label} ${from}→${to}`];
    })
    .join(" · ");
}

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
   * 道具浮窗上的穿脱：按钮长在页面里，动作交给外层——正式端是一次作业，
   * mock 是本地翻转。页面不判断成不成，只把 `pending` 与错误照原样画出来。
   *
   * 返回 Promise 的那一条会被等。道具浮窗上的动作成功就把浮窗全收掉；
   * 从手牌拖到「本人」侧板上的那一下不关侧板——人还要接着拖下一件。
   * 失败留在原地（错误由 `error` 报），所以拒绝也照常吞掉。
   */
  wear?: {
    pending: boolean;
    error: string | null;
    /** 试穿一次：服务端只算「如果这样穿」，不落账、不算回合。 */
    onPreview: (slots: EquipmentSlots) => Promise<EquipmentPreview>;
    /** 确认提交：整份布局一次落账，仍是一个回合。 */
    onApply: (slots: EquipmentSlots) => void | Promise<void>;
  };
};

/**
 * 舞台页：一位观看者此刻所见的这一个舞台。只吃观看者投影，不取数、不读路由。
 *
 * 名字里的「舞台」就是契约里的 `ActorView.stage`：这一页回答「我在哪、看得见什么」，
 * 不是「这一局」的全部界面——配置、回放之类的局级页面将来是它的兄弟，不归它管。
 *
 * 顶部留一条空栏；核心是当前舞台的一张已知地图与一手牌：地图只画地方（当前舞台、出口、
 * 走过的舞台），手牌是当前行（主角 + 未装备道具）。左下角是本人面板：牌库入口 + 三行，右缘
 * 是记录；点击主角卡展开同层的「角色详情」，手牌可以拖进右侧立绘区穿上。
 */
export default function StagePage({
  view,
  renderHistory,
  renderActions,
  notice,
  order,
  play,
  wear,
}: StagePageProps) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  /** 播放键的按下反馈计数器：每点一下换一个 key，让那一圈涟漪重新跑一遍。 */
  const [pressTick, setPressTick] = useState(0);
  /** 此刻被拖起来的那张手牌；没有拖拽时为 null。 */
  const [dragCard, setDragCard] = useState<{ cardId: string; item?: Item } | null>(null);
  /** 拖动中的预览牌库：被拖的卡换成占位，松手才落到正式牌库。 */
  const [handPreview, setHandPreview] = useState<DeckRows | null>(null);
  /** 浮层与源卡同尺寸；按下时量一次。 */
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  /**
   * 试衣间的草稿：一旦动过换装，这一份就接管「穿着」的读数，页面进入锁定态。
   *
   * 草稿只活在这一次交互里：不落库、刷新即丢。读数与可用动作用预览那一份，
   * 外观仍用真的那一份（提交后才会重算）。
   */
  const [draft, setDraft] = useState<{ slots: EquipmentSlots; preview: EquipmentPreview } | null>(
    null,
  );
  /** 试穿失败的那一句：留在换装条上，不清空已有草稿。 */
  const [draftError, setDraftError] = useState<string | null>(null);
  const dragRect = useRef<{ left: number; width: number } | null>(null);
  const dragId = useRef<string | null>(null);
  const dragFromRow = useRef<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  /**
   * 页面读的那一份投影：有草稿时把「穿着」与读数换成预览那一份，外观不动。
   *
   * 只换 `viewer` 的两块（`items` 上的 `wornSlot`、`stats`）：舞台上的人与环境仍是
   * 真的那一份——草稿是试衣间里的读数，不是世界事实。
   */
  const shownView = useMemo<GameView>(() => {
    if (draft === null) {
      return view;
    }
    return {
      ...view,
      viewer: { ...view.viewer, items: draft.preview.items, stats: draft.preview.stats },
    };
  }, [view, draft]);
  const { stage } = view;
  const viewer = shownView.viewer;
  // 已装备的道具不进牌库/手牌：它们的明细在主角卡的「本人」浮窗里点开。
  const deckItems = useMemo(
    () => viewer.items.filter((item) => item.wornSlot === undefined),
    [viewer.items],
  );
  const deck = useDeck(deckItems);
  /** 身上穿着几件：主角卡上的「穿戴 n」只数有槽位的道具。 */
  const wearCount = viewer.items.filter((item) => item.wornSlot !== undefined).length;
  /** 这一刻该谁动手；空表示顺位没跑起来。 */
  const nowActorId = order?.nextActor?.actorId ?? null;
  /** 现在是不是我的回合：提交换装是行动，只在自己的回合里做。 */
  const myTurn = nowActorId !== null && nowActorId === viewer.actorId;
  /**
   * 试穿随时可以，提交要轮到自己。
   *
   * 草稿不算回合，所以拖动不受顺位限制；「确认提交」才是一次行动（+1 计数）。
   */
  const canEquip = wear !== undefined && !wear.pending;
  const canCommit = draft !== null && myTurn && wear !== undefined && !wear.pending;
  /** 有草稿就锁住这一屏：换装没提交之前，别的动作不能落账（否则读数与结算打架）。 */
  const draftLocked = draft !== null;
  /** 草稿的差异文案：圆形键、tooltip 与角色详情共用同一句。 */
  const draftHintText = draft === null ? "" : draftHint(draft.slots, view);
  /** 提交键的 tooltip：按下会发生什么，以及为什么按不动。 */
  const commitHint = !canCommit
    ? "还没轮到你：换装等自己的回合；关掉角色详情即放弃"
    : `提交换装：${draftHintText}。提交后重算外观，并记一个回合`;
  /**
   * 播放键的字跟着「轮到谁」变。
   *
   * 同一颗键，两件事：轮到自己，按下去就是这一回合空过（不落动作，计数照加）；
   * 轮到别人，按下去是让他按自己的意思行动。顺位还没跑起来时不猜——写作「播放」。
   */
  const playLabel = nowActorId === null ? "播放" : myTurn ? "空过" : "行动";
  const playHint =
    nowActorId === null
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
   * 点一张手牌：打开它的详情；已经开着手牌详情时**替换**栈顶，不叠一层。
   * 这样「上一张复位、这一张锁定」只由栈顶那一层决定。
   */
  function openHandCard(cardId: string) {
    const next: Sheet =
      cardId === SELF_CARD_ID
        ? { kind: "me", from: "hand" }
        : { kind: "item", name: cardId, from: "hand" };
    setSheets((previous) => {
      const top = previous.at(-1);
      if (top?.kind === "me" && next.kind === "me") {
        return previous;
      }
      if (
        top?.kind === "item" &&
        top.from === "hand" &&
        next.kind === "item" &&
        top.name === next.name
      ) {
        return previous;
      }
      if (top?.kind === "me" || (top?.kind === "item" && top.from === "hand")) {
        return [...previous.slice(0, -1), next];
      }
      return [...previous, next];
    });
  }
  const topSheet = sheets.at(-1);
  /** 角色详情与手牌道具详情都不是原生 dialog；ESC 由页面接，且只关栈顶这一层。 */
  const handDetailOpen =
    (topSheet?.kind === "me" && topSheet.from !== "deck") ||
    (topSheet?.kind === "item" && topSheet.from === "hand");
  useEffect(() => {
    if (!handDetailOpen) {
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
  }, [handDetailOpen]);

  /**
   * 草稿只在角色详情开着的时候存在：**关掉那一层就是放弃**。
   *
   * 「关闭」按钮、ESC、点地图把那一层换掉——都算关闭；提交成功时草稿已经被清掉，
   * 这个 effect 不会再碰它。牌库/菜单压在上面时「角色详情」还在栈里，草稿照旧。
   */
  useEffect(() => {
    if (draft === null) {
      return;
    }
    if (sheets.some((sheet) => sheet.kind === "me")) {
      return;
    }
    setDraftError(null);
    setDraft(null);
  }, [draft, sheets]);

  /** 用一层替换当前这一层（菜单选项、牌库里点主角卡都走这里）。 */
  function replaceWith(next: Sheet) {
    setSheets((previous) => {
      const rest = previous.slice(0, -1);
      if (next.kind === "me" && rest.some((sheet) => sheet.kind === "me")) {
        return rest;
      }
      return [...rest, next];
    });
  }

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  // 手牌只画「我 + 道具」：外观泡泡也只跟「我」，旁人的变化走记录。
  const selfActor = stage.actors.find((actor) => actor.self);
  const { bubbles, clear } = useAppearanceBubble(selfActor === undefined ? [] : [selfActor], {
    enabled: APPEARANCE_BUBBLE_ENABLED,
  });

  const itemsByName = new Map(viewer.items.map((item) => [item.name, item]));
  const displayRows = handPreview ?? deck.rows;
  const handCards = displayRows[deck.activeRow] ?? [];
  /** 哪张手牌的详情正开着：它保持上移，直到换一张或关掉详情。 */
  const activeHandId =
    topSheet?.kind === "me" && topSheet.from !== "deck" && handCards.includes(SELF_CARD_ID)
      ? SELF_CARD_ID
      : topSheet?.kind === "item" && topSheet.from === "hand" && handCards.includes(topSheet.name)
        ? topSheet.name
        : null;

  const board = useRef<HTMLElement>(null);
  const seatRow = useRef<HTMLUListElement>(null);
  const [placed, setPlaced] = useState<PlacedBubble[]>([]);

  /**
   * 泡泡在牌桌的上一层：位置按卡片量出来，所以它比卡片宽也不挤卡片。
   *
   * 量的是「卡片此刻在哪儿」，所以行内横向滚动与窗口变化都要重新对位——浮层不跟着
   * 卡片一起滚，错开一眼就看得出。量完写进状态，渲染只读结果。
   */
  useLayoutEffect(() => {
    const layer = board.current;
    const row = seatRow.current;
    if (layer === null || row === null) {
      return;
    }
    const place = () => {
      const bounds = layer.getBoundingClientRect();
      setPlaced(
        bubbles.flatMap((bubble) => {
          const card = row.querySelector<HTMLElement>(`[data-actor-id="${bubble.actorId}"]`);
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
    row.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      row.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [bubbles]);

  /**
   * 试穿一次：把这一件（穿上或卸下）叠进草稿，再把整份布局交给服务端算读数。
   *
   * 只问不写：服务端只回答「如果这样穿会怎样」，回合与外观都等到确认提交。
   * 布局改回与当前穿戴一致时草稿自动消失（净变化为零，没什么可提交）。
   */
  async function stageWear(kind: "equip" | "unequip", item: Item) {
    if (wear?.onPreview === undefined) {
      return;
    }
    const slot = kind === "equip" ? item.wearableSlot?.key : item.wornSlot?.key;
    if (slot === undefined) {
      return;
    }
    const slots = { ...(draft?.slots ?? slotsOf(viewer.items)) };
    if (kind === "equip") {
      slots[slot] = item.name;
    } else {
      delete slots[slot];
    }
    setDraftError(null);
    try {
      const preview = await wear.onPreview(slots);
      setDraft(preview.unchanged ? null : { slots, preview });
      // 卸下的道具回到手牌（草稿里它已经没有槽位），把当前行拨回 I 才看得见。
      if (kind === "unequip") {
        deck.setActiveRow(0);
      }
    } catch (error) {
      setDraftError(describeApiError(error));
    }
  }

  /** 卸下一件：只是试穿；真正落账要等确认提交。 */
  async function unequipItem(item: Item) {
    await stageWear("unequip", item);
  }

  /** 确认提交：整份布局一次落账，一个回合（顺位计数 +1、外观重算一次）。 */
  async function commitDraft() {
    if (draft === null || wear === undefined) {
      return;
    }
    setDraftError(null);
    try {
      await wear.onApply(draft.slots);
      setDraft(null);
    } catch (error) {
      // 失败留在原地：草稿不丢，用户接着改或再提交。
      setDraftError(describeApiError(error));
    }
  }

  /** 一按播放：上一次留下的泡泡先收掉，新的一下的后果等新数据回来说。 */
  function step() {
    if (draftLocked) {
      return;
    }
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
    if (!handDetailOpen) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (target.closest(".character-detail, .item-detail, [data-hand-card]")) {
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
   * 拖动中实时更新预览：行内按被拖卡中心落位；拖到左下角的行按钮上，
   * 手牌会立刻切到那一行（让人看见牌去哪），占位先追加到行末。
   */
  function updateHandPreview(over: DragOverEvent["over"], delta: DragOverEvent["delta"]) {
    if (over === null) {
      return;
    }
    const overId = String(over.id);
    if (overId === DRAG_PLACEHOLDER_ID || overId === CHARACTER_PORTRAIT_DROP_ID) {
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
    if (overId === CHARACTER_PORTRAIT_DROP_ID) {
      // 拖到角色身上不是整理：先回到源行，再按槽位「试穿」——提交留给换装条上的确认。
      if (fromRow !== null) {
        deck.setActiveRow(fromRow);
      }
      const item = card.item;
      if (!canEquip || item === undefined || item.wearableSlot === undefined) {
        return;
      }
      void stageWear("equip", item);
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
      case "me": {
        const fromDeck = opened.from === "deck";
        const detail = (
          <CharacterDetail
            view={shownView}
            // 有草稿就把差异交进去：角色详情是唯一能试穿的地方，关掉它等于放弃。
            {...(draftLocked ? { draft: { hint: draftHintText } } : {})}
            activeItem={dragCard?.item ?? null}
            canEquip={canEquip}
            canUnequip={wear !== undefined && !wear.pending}
            pending={wear?.pending ?? false}
            error={draftError ?? wear?.error ?? null}
            onUnequip={(item) => {
              // 点已装备件就是卸下：角色详情不关，卸下的那件回第一行手牌。
              void unequipItem(item).catch(() => undefined);
            }}
            onClose={close}
            modal={fromDeck}
          />
        );
        return fromDeck ? (
          <Dialog bare title="角色详情" variant="detail" onClose={close}>
            {detail}
          </Dialog>
        ) : (
          detail
        );
      }
      case "item": {
        // 穿脱之后这一件换了读数：浮窗按名字重读，手里不留旧快照。
        const item = viewer.items.find((entry) => entry.name === opened.name);
        if (item === undefined) {
          return null;
        }
        // 牌库里点开的是模态浮窗：手牌被盖住，穿脱只能走这一颗按钮；
        // 手牌上点开的同层详情仍然只读，拖动那条路还在。
        const fromDeck = opened.from === "deck";
        const canUseActions = fromDeck && wear !== undefined;
        return (
          <ItemDialog
            item={item}
            onClose={close}
            layer={opened.from === "hand"}
            modal={fromDeck}
            onUnequip={canUseActions ? unequipItem : undefined}
            pending={wear?.pending ?? false}
            error={draftError ?? wear?.error ?? null}
          />
        );
      }
      case "people":
        return (
          <Dialog title="相识" onClose={close} variant="gridfill">
            <PeoplePanel view={view} />
          </Dialog>
        );
      case "places":
        return (
          <Dialog title="行迹" onClose={close} variant="gridfill">
            <PlacesPanel view={view} />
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
        // 有草稿时用预览那一份：换上武器就该看得见挥击，不能等到提交。
        return renderActions({
          onClose: close,
          ...(draft === null ? {} : { actions: draft.preview.actions }),
        });
      case "menu":
        return <MenuDialog view={view} onClose={close} onChoose={chooseFromMenu} />;
      case "deck":
        return (
          <DeckDialog
            view={shownView}
            rows={deck.rows}
            activeRow={deck.activeRow}
            onSelectRow={deck.setActiveRow}
            onReplace={deck.replace}
            onOpenItem={(name) => open({ kind: "item", name, from: "deck" })}
            onOpenSelf={() => open({ kind: "me", from: "deck" })}
            onClose={close}
          />
        );
      case "history":
        return renderHistory({ slug: view.game.slug, onClose: close });
    }
  }

  return (
    <main className="game" onPointerDownCapture={closeHandDetailOutside}>
      {/* 顶部先留一条空栏：现在没有内容，位置留给之后的阶段 / 读数。 */}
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
        <section className="board" aria-label="当前舞台" ref={board}>
          <MapCanvas
            view={view}
            onOpenStage={() => open({ kind: "stage" })}
            onOpenExit={(node) => open({ kind: "exit", node })}
            onOpenVisited={() => open({ kind: "places" })}
          />
          {/* 地图到此为止：下面这条操作带是另一层，手牌跨在交界上。 */}
          <div className="board__dock" />

          {/* 手牌：当前行（主角 + 未装备道具），按行序横向滚动。 */}
          <div className="board__seats">
            <HandRow
              rowRef={seatRow}
              cards={handCards}
              itemsByName={itemsByName}
              viewer={viewer}
              wearCount={wearCount}
              activeHandId={activeHandId}
              dragCard={dragCard}
              dragSize={dragSize}
              onOpenCard={openHandCard}
            />

            {/*
             * 右下角圆形键：平时是播放键，有换装草稿时它就是**提交键**。
             *
             * 颜色与文字一起回答「下一步能做什么」：暖金「提交」= 按下去就把这次换装落成
             * 一个回合；灰「提交」= 还没轮到你；没有草稿时回到播放键的三档（空过 / 行动 / 播放）。
             */}
            {play === undefined && !draftLocked ? null : (
              <button
                type="button"
                className={`play-fab play-fab--${
                  draftLocked ? (canCommit ? "mine" : "idle") : playTone
                }`}
                disabled={
                  draftLocked ? !canCommit || (wear?.pending ?? false) : (play?.pending ?? false)
                }
                onClick={() => {
                  if (draftLocked) {
                    void commitDraft();
                    return;
                  }
                  setPressTick((tick) => tick + 1);
                  step();
                }}
                title={draftLocked ? commitHint : playHint}
              >
                {pressTick === 0 || draftLocked ? null : (
                  <span key={pressTick} className="play-fab__ripple" aria-hidden="true" />
                )}
                <span className="play-fab__mark" aria-hidden="true">
                  {draftLocked ? "✓" : "▶"}
                </span>
                <span className="play-fab__label">
                  {draftLocked ? ((wear?.pending ?? false) ? "提交中" : "提交") : playLabel}
                </span>
                {draftLocked ? (
                  <span className="play-fab__hint">{draft === null ? "" : draftHintText}</span>
                ) : null}
              </button>
            )}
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
          {dragCard === null ? null : dragCard.cardId === SELF_CARD_ID ? (
            <div className="card card--self hand-overlay" style={dragSize ?? undefined}>
              <SelfCardFace name={viewer.name} wearCount={wearCount} />
            </div>
          ) : dragCard.item === undefined ? null : (
            <div className="card card--item hand-overlay" style={dragSize ?? undefined}>
              <ItemCardFace item={dragCard.item} />
            </div>
          )}
        </DragOverlay>
        <SelfPanel
          rows={displayRows}
          activeRow={deck.activeRow}
          onOpenMenu={() => open({ kind: "menu" })}
          onOpenDeck={() => open({ kind: "deck" })}
          onSelectRow={deck.setActiveRow}
        />
      </DndContext>

      {/* 右侧边缘的记录入口：常驻一条窄键，点开就是现有的记录侧板。 */}
      <button
        type="button"
        className="record-tab"
        aria-label={unread === 0 ? "记录" : `记录（${unread} 条未读）`}
        onClick={() => {
          markRead();
          open({ kind: "history" });
        }}
      >
        <span className="record-tab__mark" aria-hidden="true">
          «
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
  viewer,
  wearCount,
  activeHandId,
  dragCard,
  dragSize,
  onOpenCard,
}: {
  rowRef: { current: HTMLUListElement | null };
  cards: readonly string[];
  itemsByName: Map<string, Item>;
  viewer: GameView["viewer"];
  wearCount: number;
  activeHandId: string | null;
  dragCard: { cardId: string; item?: Item } | null;
  dragSize: { width: number; height: number } | null;
  onOpenCard: (cardId: string) => void;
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
                  className="card hand-card hand-ghost"
                  aria-hidden="true"
                  style={dragSize ?? undefined}
                >
                  {dragCard?.cardId === SELF_CARD_ID ? (
                    <SelfCardFace name={viewer.name} wearCount={wearCount} />
                  ) : dragCard?.item === undefined ? null : (
                    <ItemCardFace item={dragCard.item} />
                  )}
                </div>
              </li>
            );
          }
          if (id === SELF_CARD_ID) {
            return (
              <li key={id} className="board__cell">
                <HandCard
                  cardId={SELF_CARD_ID}
                  label={`主角 ${viewer.name}`}
                  name={viewer.name}
                  actorId={viewer.actorId}
                  wearCount={wearCount}
                  active={activeHandId === SELF_CARD_ID}
                  onOpen={() => onOpenCard(SELF_CARD_ID)}
                />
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

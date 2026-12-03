import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  pointerWithin,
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
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import CharacterDetail, { CHARACTER_PORTRAIT_DROP_ID } from "./CharacterDetail";
import Dialog from "./Dialog";
import DeckDialog from "./deck/DeckDialog";
import { SELF_CARD_ID } from "./deck/deck";
import HandCard from "./deck/HandCard";
import { ItemCardFace } from "./deck/ItemCard";
import SelfCard from "./deck/SelfCard";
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
  | { kind: "me" }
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
  | { kind: "item"; name: string };

type Item = GameView["viewer"]["items"][number];

/** 菜单里的选择落到哪一叠浮窗。 */
const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  me: { kind: "me" },
  act: { kind: "act" },
  people: { kind: "people" },
  places: { kind: "places" },
};

/** 泡泡与卡顶之间的那条缝。 */
const BUBBLE_GAP = 14;
/** 泡泡最窄到这里：比卡片宽一号，一句话才不至于挤成三行半。 */
const BUBBLE_MIN_WIDTH = 380;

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
  renderActions: (args: { onClose: () => void }) => ReactNode;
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
    onEquip: (item: GameView["viewer"]["items"][number]) => void | Promise<void>;
    onUnequip: (item: GameView["viewer"]["items"][number]) => void | Promise<void>;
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
  /** 此刻被拖起来的那张手牌；没有拖拽时为 null。 */
  const [activeHandItem, setActiveHandItem] = useState<Item | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const { stage, viewer } = view;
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
  /** 现在是不是我的回合：穿脱是一次行动，只在自己的回合里发生。 */
  const myTurn = nowActorId !== null && nowActorId === viewer.actorId;
  const meOpen = sheets.some((sheet) => sheet.kind === "me");
  /** 换装是行动：详情开着、轮到自己、且没有作业在跑，手牌才拖得动。 */
  const canEquip = myTurn && wear !== undefined && !wear.pending;
  const handDraggable = meOpen && canEquip;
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
  // 浮窗是栈：牌库里点道具会压在它上面，关掉这一层退回去一层。
  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));
  /** 展开「本人」：已经开着就不再加一层，免得同一块侧板叠两次。 */
  const openMe = () =>
    setSheets((previous) =>
      previous.some((sheet) => sheet.kind === "me") ? previous : [...previous, { kind: "me" }],
    );
  /**
   * 角色详情不是原生 dialog，ESC 由页面自己接；只在这一层是栈顶时关，
   * 压在它上面的道具浮窗/菜单仍由它们自己处理 ESC。
   */
  useEffect(() => {
    if (sheets.at(-1)?.kind !== "me") {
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
  }, [sheets]);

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
  const { bubbles, clear } = useAppearanceBubble(selfActor === undefined ? [] : [selfActor]);

  const itemsByName = new Map(view.viewer.items.map((item) => [item.name, item]));
  const handCards = deck.rows[deck.activeRow] ?? [];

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
   * 穿脱成功就把整个栈收掉，退回棋盘：这一下改的是卡上看得见的东西（外观、未读数），
   * 挡在浮窗后面等于白改。失败不动——错误要留在浮窗里给人看。
   */
  function wearThenClose(
    run: ((item: GameView["viewer"]["items"][number]) => void | Promise<void>) | undefined,
    item: GameView["viewer"]["items"][number],
  ) {
    if (run === undefined) {
      return;
    }
    void Promise.resolve(run(item)).then(
      () => setSheets([]),
      () => undefined,
    );
  }

  /** 一按播放：上一次留下的泡泡先收掉，新的一下的后果等新数据回来说。 */
  function step() {
    clear();
    play?.onStep();
  }

  /** 菜单是选择器：选一项就把它换成那一项，关掉那一层回到棋盘。 */
  function chooseFromMenu(choice: MenuChoice) {
    replaceWith(MENU_SHEETS[choice]);
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current as { item?: Item } | undefined;
    setActiveHandItem(data?.item ?? null);
  }

  function handleDragCancel() {
    setActiveHandItem(null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const item = activeHandItem;
    setActiveHandItem(null);
    if (item === null || event.over?.id !== CHARACTER_PORTRAIT_DROP_ID) {
      return;
    }
    if (!canEquip || item.wearableSlot === undefined || wear?.onEquip === undefined) {
      return;
    }
    // 拖到角色身上：槽位由引擎决定；侧板不关，接着还能拖下一件。
    void Promise.resolve(wear.onEquip(item)).catch(() => undefined);
  }

  function renderSheet(opened: Sheet) {
    switch (opened.kind) {
      case "me":
        return (
          <CharacterDetail
            view={view}
            activeItem={activeHandItem}
            canEquip={canEquip}
            canUnequip={canEquip}
            pending={wear?.pending ?? false}
            error={wear?.error ?? null}
            onUnequip={(item) => {
              if (!canEquip || wear?.onUnequip === undefined) {
                return;
              }
              // 点已装备件就是卸下：角色详情不关，卸下的那件直接回手牌。
              void Promise.resolve(wear.onUnequip(item)).catch(() => undefined);
            }}
            onClose={close}
          />
        );
      case "item": {
        // 穿脱之后这一件换了读数：浮窗按名字重读，手里不留旧快照。
        const item = view.viewer.items.find((entry) => entry.name === opened.name);
        return item === undefined ? null : (
          <ItemDialog
            item={item}
            onClose={close}
            onEquip={(item) => wearThenClose(wear?.onEquip, item)}
            onUnequip={(item) => wearThenClose(wear?.onUnequip, item)}
            pending={wear?.pending ?? false}
            error={wear?.error ?? null}
            locked={!myTurn}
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
            onOpenItem={(name) => open({ kind: "item", name })}
            onOpenSelf={() => replaceWith({ kind: "me" })}
            onClose={close}
          />
        );
      case "history":
        return renderHistory({ slug: view.game.slug, onClose: close });
    }
  }

  return (
    <main className="game">
      {/* 顶部先留一条空栏：现在没有内容，位置留给之后的阶段 / 读数。 */}
      <header className="game__top" />

      {notice === undefined ? null : <div className="game__notice">{notice}</div>}

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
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
            <ul className="board__row" ref={seatRow}>
              {handCards.length === 0 ? (
                <li className="board__cell board__cell--empty">这一行还没有牌</li>
              ) : (
                handCards.map((id) => {
                  if (id === SELF_CARD_ID) {
                    return (
                      <li key={id} className="board__cell">
                        <SelfCard
                          name={viewer.name}
                          actorId={viewer.actorId}
                          wearCount={wearCount}
                          isNext={viewer.actorId === nowActorId}
                          onOpen={openMe}
                        />
                      </li>
                    );
                  }
                  const item = itemsByName.get(id);
                  return item === undefined ? null : (
                    <li key={id} className="board__cell">
                      <HandCard
                        item={item}
                        enabled={handDraggable}
                        onOpen={() => open({ kind: "item", name: item.name })}
                      />
                    </li>
                  );
                })
              )}
            </ul>

            {/* 播放键钉在右下角：桌面上鼠标在手边，不必横穿一屏去点顶栏。 */}
            {play === undefined ? null : (
              <button
                type="button"
                className="play-fab"
                disabled={play.pending}
                onClick={step}
                title={playHint}
              >
                <span className="play-fab__mark" aria-hidden="true">
                  ▶
                </span>
                <span className="play-fab__label">{playLabel}</span>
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
          {activeHandItem === null ? null : (
            <div className="card card--item hand-overlay">
              <ItemCardFace item={activeHandItem} />
            </div>
          )}
        </DragOverlay>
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

      <SelfPanel
        viewer={viewer}
        rows={deck.rows}
        activeRow={deck.activeRow}
        onOpenMenu={() => open({ kind: "menu" })}
        onOpenDeck={() => open({ kind: "deck" })}
        onSelectRow={deck.setActiveRow}
      />
    </main>
  );
}

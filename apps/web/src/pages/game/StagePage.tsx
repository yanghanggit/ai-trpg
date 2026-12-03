import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";
import ItemDialog from "./ItemDialog";
import MenuDialog, { type MenuChoice } from "./MenuDialog";
import ExitPanel from "./map/ExitPanel";
import MapCanvas from "./map/MapCanvas";
import type { MapNode } from "./map/mapView";
import ActorPanel from "./panels/ActorPanel";
import AnchorPanel from "./panels/AnchorPanel";
import InventoryPanel from "./panels/InventoryPanel";
import MePanel from "./panels/MePanel";
import PeoplePanel from "./panels/PeoplePanel";
import PlacesPanel from "./panels/PlacesPanel";
import StagePanel from "./panels/StagePanel";
import { type StageBubble, useAppearanceBubble } from "./useAppearanceBubble";
import { useUnreadMessages } from "./useUnreadMessages";

/**
 * 打开的是哪一张浮窗。卡片与顶部按钮共用这一个状态。
 *
 * 浮窗是个栈：本人里点 inventory 会在它上面再开一层，关掉这一层退回去。
 */
type Sheet =
  | { kind: "me" }
  | { kind: "inventory" }
  | { kind: "people" }
  | { kind: "places" }
  | { kind: "act" }
  | { kind: "history" }
  | { kind: "stage" }
  | { kind: "menu" }
  | { kind: "exit"; node: MapNode }
  | { kind: "anchor"; anchor: GameView["stage"]["anchors"][number] }
  | { kind: "actor"; actor: GameView["stage"]["actors"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  | { kind: "item"; name: string };

/** 菜单里的选择落到哪一叠浮窗。 */
const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  me: { kind: "me" },
  act: { kind: "act" },
  inventory: { kind: "inventory" },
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
   * 清单要连服务端才拿得到，页面只负责开与关；mock 传 fixture，同一个按钮照样点得开。
   */
  renderActions: (args: { onClose: () => void }) => ReactNode;
  /** 顶上的一条提示（例如「这一局有回合在跑」）；内容由外层决定，页面只留位置。 */
  notice?: ReactNode;
  /**
   * 当前顺位：只用来给在场角色排序与标出「轮到谁」。
   *
   * 顺位是全世界的，卡片只有这一个舞台的人，两个集合不等——所以顺序按名次，
   * 不在这条顺位上的（顺位开后进来的、之后出生的）按投影原序接在末尾。
   */
  order?: ActionOrder | null;
  /** 播放键：按一下走一个人。编排在容器里跑，页面只画一颗键。 */
  play?: { pending: boolean; onStep: () => void };
  /**
   * 道具浮窗上的穿脱：按钮长在页面里，动作交给外层——正式端是一次作业，
   * mock 是本地翻转。页面不判断成不成，只把 `pending` 与错误照原样画出来。
   *
   * 返回 Promise 的那一条会被等：换装成功就把浮窗全关掉，让人看见棋盘上的变化；
   * 失败留在原地（错误由 `error` 报），所以拒绝也照常吞掉。
   */
  wear?: {
    pending: boolean;
    error: string | null;
    onEquip: (item: GameView["viewer"]["items"][number]) => void | Promise<void>;
    onUnequip: (item: GameView["viewer"]["items"][number]) => void | Promise<void>;
  };
};

/** 按顺位名次排在场的人；没有名次的接在末尾，保持投影原序。 */
function orderedBySeat<T extends { actorId: string }>(
  actors: readonly T[],
  order: ActionOrder | null | undefined,
): T[] {
  const seats = new Map<string, number>();
  for (const entry of order?.entries ?? []) {
    seats.set(entry.actorId, entry.position);
  }
  const rank = (actor: T) => seats.get(actor.actorId) ?? Number.MAX_SAFE_INTEGER;
  // 排序稳定：没上榜的人名次相同，相对次序仍是投影给的。
  return [...actors].sort((left, right) => rank(left) - rank(right));
}

/**
 * 舞台页：一位观看者此刻所见的这一个舞台。只吃观看者投影，不取数、不读路由。
 *
 * 名字里的「舞台」就是契约里的 `ActorView.stage`：这一页回答「我在哪、看得见什么」，
 * 不是「这一局」的全部界面——配置、回放之类的局级页面将来是它的兄弟，不归它管。
 *
 * 顶部不再常驻任何东西：身份、读数与入口都收在左下角小骷髅打开的菜单里，先把整片版面
 * 让给地图。菜单是临时的选择器，选一项就换成那一项；地图与手牌落位后会逐步缩小。
 *
 * 核心区是一张已知地图与一手牌：地图只画地方（当前舞台、出口、走过的舞台），手牌放在场的人；
 * 锚点与环境这些细节留给点开舞台点之后的浮窗。
 * 卡片与地图节点只放名字与可扫读的读数；描写类文本（环境、外观）都在浮窗里——
 * 那是给模型读的上下文，不是主页要铺的东西。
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
  const { stage, viewer } = view;
  const maxHp = viewer.stats.find((stat) => stat.key === "maxHp")?.value ?? 0;
  /** 这一刻该谁动手；空表示顺位没跑起来，卡片只按原序排。 */
  const nowActorId = order?.nextActor?.actorId ?? null;
  /** 现在是不是我的回合：穿脱是一次行动，只在自己的回合里发生。 */
  const myTurn = nowActorId !== null && nowActorId === viewer.actorId;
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
  // 浮窗是栈：本人里点背包会压在它上面，关掉这一层退回去一层。
  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  const { bubbles, clear } = useAppearanceBubble(stage.actors);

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
    setSheets((previous) => [...previous.slice(0, -1), MENU_SHEETS[choice]]);
  }

  function renderSheet(opened: Sheet) {
    switch (opened.kind) {
      case "me":
        return (
          <Dialog title="本人" onClose={close}>
            <MePanel view={view} />
          </Dialog>
        );
      case "inventory":
        return (
          <Dialog title="背包" onClose={close} variant="gridfill">
            <InventoryPanel
              items={view.viewer.items}
              onOpenItem={(name) => open({ kind: "item", name })}
            />
          </Dialog>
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
      case "actor":
        return (
          <Dialog title={opened.actor.name} onClose={close}>
            <ActorPanel actor={opened.actor} />
          </Dialog>
        );
      case "act":
        return renderActions({ onClose: close });
      case "menu":
        return <MenuDialog view={view} onClose={close} onChoose={chooseFromMenu} />;
      case "history":
        return renderHistory({ slug: view.game.slug, onClose: close });
    }
  }

  return (
    <main className="game">
      {/* 顶部先留一条空栏：现在没有内容，位置留给之后的阶段 / 读数。 */}
      <header className="game__top" />

      {notice === undefined ? null : <div className="game__notice">{notice}</div>}

      <section className="board" aria-label="当前舞台" ref={board}>
        <MapCanvas
          view={view}
          onOpenStage={() => open({ kind: "stage" })}
          onOpenExit={(node) => open({ kind: "exit", node })}
          onOpenVisited={() => open({ kind: "places" })}
        />
        {/* 地图到此为止：下面这条操作带是另一层，手牌跨在交界上。 */}
        <div className="board__dock" />

        {/* 角色行连它右边那颗播放键一起包起来：键的下边缘要贴着卡片的下边缘。 */}
        <div className="board__seats">
          <ul className="board__row" ref={seatRow}>
            {orderedBySeat(stage.actors, order).map((item) => {
              // 两个通道分开：「我」走配色（恒定的身份），「轮到谁」走位置与符号（会变的时刻）。
              const card = [
                "card",
                item.self ? "card--self" : "",
                item.actorId === nowActorId ? "card--now" : "",
                item.alive ? "" : "card--faded",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <li key={item.actorId} className="board__cell">
                  <button
                    type="button"
                    className={card}
                    data-actor-id={item.actorId}
                    onClick={() =>
                      item.self ? open({ kind: "me" }) : open({ kind: "actor", actor: item })
                    }
                  >
                    {item.actorId === nowActorId ? (
                      <span className="card__now" title="轮到他">
                        ▶
                      </span>
                    ) : null}
                    <span className="card__kind">{item.self ? "我" : "角色"}</span>
                    <span className="card__title">{item.name}</span>
                    {/* 引用（`#12` 或称呼）不上面板：点开这张卡里面就有，卡面只留人物。 */}
                    {item.alive ? null : <span className="card__hint">已死</span>}
                  </button>
                </li>
              );
            })}
          </ul>

          {/* 同一颗键钉在卡片行右侧的空白里：桌面上鼠标在手边，不必横穿一屏去点顶栏。 */}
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
      </section>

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

      {/* 左下角的小骷髅：身份、读数与入口都收在它打开的菜单里，顶部不再常驻。 */}
      <button
        type="button"
        className="self-fab"
        aria-label="本人与菜单"
        onClick={() => open({ kind: "menu" })}
      >
        <span className="self-fab__portrait" aria-hidden="true">
          <SkullIcon />
        </span>
        <span className="self-fab__meters" aria-hidden="true">
          <span className="self-fab__hp">
            {viewer.hp}
            <span className="self-fab__max">/{maxHp}</span>
          </span>
          {viewer.stats
            .filter((stat) => stat.key !== "maxHp")
            .map((stat) => (
              <span key={stat.key} className="self-fab__stat">
                <span className="self-fab__stat-label">{stat.label}</span>
                <span className="self-fab__stat-value">{stat.value}</span>
              </span>
            ))}
        </span>
      </button>

      {sheets.map((sheet, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 栈只在栈尾进出，层数就是稳定的身份
        <Fragment key={`${index}-${sheet.kind}`}>{renderSheet(sheet)}</Fragment>
      ))}
    </main>
  );
}

/** 左下角那颗小骷髅：只是开关，读数在它打开的菜单里。 */
function SkullIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path
        d="M12 3a7 7 0 0 0-7 7v2.6c0 1.4.8 2.6 2 3.2V19a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-3.2c1.2-.6 2-1.8 2-3.2V10a7 7 0 0 0-7-7Z"
        strokeLinejoin="round"
      />
      <circle cx="9.2" cy="10.3" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="14.8" cy="10.3" r="1.4" fill="currentColor" stroke="none" />
      <path d="M11 14.6 12 16l1-1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

import { Fragment, type ReactNode, useState } from "react";
import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";
import ItemDialog from "./ItemDialog";
import ActorPanel from "./panels/ActorPanel";
import AnchorPanel from "./panels/AnchorPanel";
import InventoryPanel from "./panels/InventoryPanel";
import MePanel from "./panels/MePanel";
import PeoplePanel from "./panels/PeoplePanel";
import PlacesPanel from "./panels/PlacesPanel";
import StagePanel from "./panels/StagePanel";
import { useAppearanceBubble } from "./useAppearanceBubble";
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
  | { kind: "anchor"; anchor: GameView["stage"]["anchors"][number] }
  | { kind: "actor"; actor: GameView["stage"]["actors"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  | { kind: "item"; name: string };

type StagePageProps = {
  view: GameView;
  /**
   * 「记录」的内容由外层注入：页面不取数，mock 因此也能打开同一个浮窗。
   * 回调里要带上 `onClose`，关闭动作由页面自己管。
   */
  renderHistory: (args: { slug: string; onClose: () => void }) => ReactNode;
  /**
   * 「动作」浮窗：这一版只显示此刻能用的动作清单，内容由外层注入。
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

/** 头像上的字：本名的第一个字（引号、括号里的部分不算）。 */
function initialOf(name: string): string {
  const plain = name.split(/[（(“"]/)[0]?.trim() ?? "";
  return plain.slice(0, 1) || "?";
}

/**
 * 舞台页：一位观看者此刻所见的这一个舞台。只吃观看者投影，不取数、不读路由。
 *
 * 名字里的「舞台」就是契约里的 `ActorView.stage`：这一页回答「我在哪、看得见什么」，
 * 不是「这一局」的全部界面——配置、回放之类的局级页面将来是它的兄弟，不归它管。
 *
 * 页面分两段：顶部四颗按钮是围绕此刻的四个抽屉（本人／相识／行迹／记录），
 * 核心区是两排卡片：舞台与它的锚点、在场角色。出口不占卡片——有出口时在舞台卡上留一个计数，
 * 打开舞台浮窗才列成按钮：从哪扇门出去属于「这个舞台」，不属于「我此刻看得见的东西」。卡片只放名字与一句提示，
 * 描写类文本（环境、外观）都在浮窗里——那是给模型读的上下文，不是主页要铺的东西。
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
  /** 出口数：封着的也算一扇，但两样都没有时卡面不报数，省下一行。 */
  const exits = stage.exits.length + stage.sealedExits.length;
  /** 这一刻该谁动手；空表示顺位没跑起来，卡片只按原序排。 */
  const nowActorId = order?.nextActor?.actorId ?? null;
  // 浮窗是栈：本人里点背包会压在它上面，关掉这一层退回去一层。
  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));

  const { unread, markRead } = useUnreadMessages(view.messageCursor);
  const { bubbles, dismiss, clear } = useAppearanceBubble(stage.actors);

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
      case "actor":
        return (
          <Dialog title={opened.actor.name} onClose={close}>
            <ActorPanel actor={opened.actor} />
          </Dialog>
        );
      case "act":
        return renderActions({ onClose: close });
      case "history":
        return renderHistory({ slug: view.game.slug, onClose: close });
    }
  }

  return (
    <main className="game">
      <nav className="game__bar">
        <div className="game__identity">
          <button
            type="button"
            className="avatar"
            aria-label="本人"
            onClick={() => open({ kind: "me" })}
          >
            <span aria-hidden="true">{initialOf(viewer.name)}</span>
          </button>
          <dl className="vitals">
            <div className="vitals__hp">
              <dt>生命</dt>
              <dd>
                {viewer.hp}
                <span className="vitals__max"> / {maxHp}</span>
              </dd>
            </div>
            {viewer.stats
              .filter((stat) => stat.key !== "maxHp")
              .map((stat) => (
                <div key={stat.key}>
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>
              ))}
          </dl>
        </div>

        <div className="game__actions">
          {play === undefined ? null : (
            <button type="button" className="action" disabled={play.pending} onClick={step}>
              播放
            </button>
          )}
          <button type="button" className="action" onClick={() => open({ kind: "act" })}>
            动作
          </button>
          <button type="button" className="action" onClick={() => open({ kind: "inventory" })}>
            背包
          </button>
          <button type="button" className="action" onClick={() => open({ kind: "people" })}>
            相识
          </button>
          <button type="button" className="action" onClick={() => open({ kind: "places" })}>
            行迹
          </button>
          <button
            type="button"
            className="action"
            aria-label={unread === 0 ? "记录" : `记录（${unread} 条未读）`}
            onClick={() => {
              markRead();
              open({ kind: "history" });
            }}
          >
            记录
            {unread === 0 ? null : (
              <span className="action__badge" aria-hidden="true">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </button>
        </div>
      </nav>

      {notice === undefined ? null : <div className="game__notice">{notice}</div>}

      <section className="board" aria-label="当前舞台">
        <ul className="board__row">
          <li>
            <button type="button" className="card" onClick={() => open({ kind: "stage" })}>
              <span className="card__kind">舞台</span>
              <span className="card__title">{stage.name}</span>
              <span className="card__hint">
                {/* 环境原文可能是整段（真实数据两百多字），卡面只放开头几行当摘要。 */}
                <span className="card__line card__line--clamp">{stage.environment}</span>
                {exits === 0 ? null : <span className="card__line card__count">出口 {exits}</span>}
              </span>
            </button>
          </li>

          {stage.anchors.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                className="card card--anchor"
                onClick={() => open({ kind: "anchor", anchor: item })}
              >
                <span className="card__kind">锚点</span>
                <span className="card__title">{item.label}</span>
                <span className="card__hint">
                  {item.description === undefined ? null : (
                    <span className="card__line">{item.description}</span>
                  )}
                  {/* 没有道具就不报数：空锚点不需要一行「空的」占地方。 */}
                  {item.items.length === 0 ? null : (
                    <span className="card__line card__count">道具 {item.items.length}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>

        {/* 角色行连它右边那颗播放键一起包起来：键的下边缘要贴着卡片的下边缘。 */}
        <div className="board__seats">
          <ul className="board__row">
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
              const bubble = bubbles.find((entry) => entry.actorId === item.actorId);
              return (
                <li key={item.actorId} className="board__cell">
                  <button
                    type="button"
                    className={card}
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
                  {/* 泡泡是卡上的客人，不是卡的一部分：点它只是收掉这句话，不会打开浮窗。 */}
                  {bubble === undefined ? null : (
                    <button type="button" className="bubble" onClick={() => dismiss(item.actorId)}>
                      <span className="bubble__text">{bubble.text}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {/* 同一颗键钉在卡片行右侧的空白里：桌面上鼠标在手边，不必横穿一屏去点顶栏。 */}
          {play === undefined ? null : (
            <button type="button" className="play-fab" disabled={play.pending} onClick={step}>
              <span className="play-fab__mark" aria-hidden="true">
                ▶
              </span>
              <span className="play-fab__label">播放</span>
            </button>
          )}
        </div>
      </section>

      {sheets.map((sheet, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 栈只在栈尾进出，层数就是稳定的身份
        <Fragment key={`${index}-${sheet.kind}`}>{renderSheet(sheet)}</Fragment>
      ))}
    </main>
  );
}

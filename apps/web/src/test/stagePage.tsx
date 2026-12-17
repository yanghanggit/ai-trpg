/** 舞台页各场景用例的共用件：顺位、换装、渲染与几颗键。 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import type { ActionOrder } from "../features/action-order/useActionOrder";
import { buildEventContext } from "../features/events/eventContext";
import { setDebugDetails } from "../features/viewer/useDebugDetails";
import { setNpcFullInfo } from "../features/viewer/useNpcFullInfo";
import { setRevealNames } from "../features/viewer/useRevealNames";
import { setRevealStageNames } from "../features/viewer/useRevealStageNames";
import { gameOrders } from "../mock/fixtures/game";
import HistoryDrawer from "../pages/game/history/HistoryDrawer";
import StagePage from "../pages/game/StagePage";
import { gameViewFixtures, gameViewHistory } from "../test/gameViews";

/** 摊开某只锚点的屉：点卡右缘那枚件数。默认就开着，所以这里只在收着时补一下。 */
export function openTray(canvas: HTMLElement, anchorLabel: string): void {
  const pull = within(canvas).getByRole("button", { name: new RegExp(`^${anchorLabel} · 道具`) });
  if (pull.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(pull);
  }
}

/** 把一条顺位拨到某个人手上。 */
export function orderAt(order: ActionOrder | null | undefined, actorId: string): ActionOrder {
  if (order === null || order === undefined) {
    throw new Error("fixture 里没有这条顺位");
  }
  const at = order.slots.find((slot) => slot.actorId === actorId);
  return {
    ...order,
    nextActors:
      at === undefined
        ? []
        : [
            {
              actorId: at.actorId,
              actorName: at.actorName,
              control: at.control,
              alive: at.alive,
              laneId: at.laneId,
            },
          ],
  };
}

/** 一份多车道的名单：每条车道一个舞台的头一个人，`laneId` 就是舞台 id。 */
export function orderWithLanes(
  order: ActionOrder | null | undefined,
  heads: readonly { actorId: string; laneId: string }[],
): ActionOrder {
  if (order === null || order === undefined) {
    throw new Error("fixture 里没有这条顺位");
  }
  return {
    ...order,
    strategy: "lanes",
    // 槽位与名单同源：名字表、进度表读的是这两份，不能一个有一个没有。
    slots: heads.map((head) => ({
      actorId: head.actorId,
      actorName: head.actorId,
      agility: 5,
      laneId: head.laneId,
      control: "agent" as const,
      alive: true,
      acted: false,
      empty: false,
    })),
    nextActors: heads.map((head) => ({
      actorId: head.actorId,
      actorName: head.actorId,
      control: "agent" as const,
      alive: true,
      laneId: head.laneId,
    })),
    worldPending: false,
  };
}

/**
 * 一条轮到「我」的顺位。
 *
 * 换装草稿只在轮到自己的时候改——所以凡是点「装备 / 卸下」的用例，
 * 都得先有一份指着自己的顺位，否则按钮是灰的。
 */
export function orderOnMe(): ActionOrder {
  return orderAt(gameOrders["dark-fantasy:broken-bridge-inn"]?.active, "t1");
}

/** 与 `gameViewFixtures` 同一套 id 的一条轮到我的顺位。 */
export function orderOnMeInView(): ActionOrder {
  return orderAt(gameOrders["dark-fantasy:crow-grave"]?.graveyard, "a1");
}

/** 换装：一次点击一条服务器草稿命令；预览回来才算改过。 */
export function equipmentFor(overrides: { allowed?: { equip: boolean; unequip: boolean } } = {}) {
  return {
    pending: false,
    error: null,
    // 能力门读引擎那份清单：这两个角色的内容都声明了换装。
    allowed: overrides.allowed ?? { equip: true, unequip: true },
    onEquip: vi.fn(),
    onUnequip: vi.fn(),
    onDismissError: vi.fn(),
  };
}

export type GameProps = Parameters<typeof StagePage>[0];

export function renderGame(
  state: keyof typeof gameViewFixtures = "active",
  {
    draft,
    planMove,
    planPickup,
    planAnnounce,
    addIdentity,
    play,
    order,
    actions,
    roster,
    revealNames,
    revealStageNames,
    npcFullInfo,
    showOrderProjectionOnMap,
  }: Pick<
    GameProps,
    | "draft"
    | "planMove"
    | "planPickup"
    | "planAnnounce"
    | "addIdentity"
    | "play"
    | "order"
    | "actions"
    | "roster"
    | "revealNames"
    | "revealStageNames"
    | "npcFullInfo"
    | "showOrderProjectionOnMap"
  > = {},
) {
  // 不套 Router：这一页不该依赖路由（没有返回入口之类的导航）。
  return render(
    <StagePage
      view={gameViewFixtures[state]}
      renderActions={({ onClose }) => (
        <button type="button" onClick={onClose}>
          提交这一回合
        </button>
      )}
      draft={draft}
      planMove={planMove}
      planPickup={planPickup}
      planAnnounce={planAnnounce}
      addIdentity={addIdentity}
      play={play}
      order={order}
      actions={actions}
      roster={roster}
      revealNames={revealNames}
      revealStageNames={revealStageNames}
      npcFullInfo={npcFullInfo}
      showOrderProjectionOnMap={showOrderProjectionOnMap}
      renderHistory={({ onClose }) => (
        <HistoryDrawer
          onClose={onClose}
          context={buildEventContext(gameViewFixtures[state], roster)}
          revealNames={revealNames}
          revealStageNames={revealStageNames}
          history={{
            items: gameViewHistory[state],
            total: gameViewHistory[state].length,
            hasMore: false,
            loadMore: () => undefined,
            loading: false,
            loadingMore: false,
          }}
        />
      )}
    />,
  );
}

/**
 * 顶部不再常驻入口：入口都从左缘那条「菜单」窄键打开的菜单里点。
 *
 * 菜单是选择器：选一项就把它换成那一项，所以选择之后下层不会还留着菜单。
 */
export function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "菜单" }));
  return screen.getByRole("dialog", { name: "菜单" });
}

export function chooseFromMenu(name: string | RegExp) {
  const menu = openMenu();
  // 每项都带一句说明：按开头的标签匹配，注释不参与定位。
  fireEvent.click(
    within(menu).getByRole("button", {
      name: typeof name === "string" ? new RegExp(`^${name}`) : name,
    }),
  );
}

/** 世界地图是画布右上角那颗键切出来的第二张画布。 */
export function openMap() {
  fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
  return screen.getByRole("region", { name: "已知地图" });
}

/** 右侧边缘那条窄键：记录不进菜单，和左缘的「菜单」是同一对。 */
export function openRecord() {
  fireEvent.click(screen.getByRole("button", { name: /^记录/ }));
}

// 调试开关是浏览器本地偏好：一个用例打开它，不该漏到下一个。
afterEach(() => {
  setDebugDetails(false);
  setRevealNames(false);
  setRevealStageNames(false);
  setNpcFullInfo(false);
});

/**
 * 手牌上的那张：画布上的锚点也可能放着同名的一件，所以只在手牌带里找。
 */
export function handCard(name: RegExp): HTMLElement {
  const hand = document.querySelector(".board__seats");
  if (hand === null) {
    throw new Error("找不到手牌带");
  }
  return within(hand as HTMLElement).getByRole("button", { name });
}

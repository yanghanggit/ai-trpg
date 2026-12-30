import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { bellMonasteryFixtures, bellMonasteryHistory } from "./bellMonastery";
import { innFixtures, innHistory } from "./brokenBridgeInn";
import { crowGraveFixtures, crowGraveHistory } from "./crowGrave";

/**
 * 剧本 → 局内页上的样子，键是 `apps/server/seeds/index.ts` 里的内容包名
 * （与目录里那几屏的 `script` 对得上）。形状即生成契约 `ActorView`。
 */
export const gameVariants: Record<string, Record<string, GameView>> = {
  "dark-fantasy:broken-bridge-inn": innFixtures,
  "dark-fantasy:bell-monastery": bellMonasteryFixtures,
  "dark-fantasy:crow-grave": crowGraveFixtures,
};

/**
 * 穿脱之后的两段外观：mock 没有模型，各写一句顶上。
 *
 * 两段必须是两句话：收起来之后若与原来那句一样，卡上就不会冒泡泡。
 */
export const gameDressedAppearances: Record<string, string> = {
  "dark-fantasy:broken-bridge-inn": innFixtures.changed.viewer.appearance,
  "dark-fantasy:bell-monastery": `${bellMonasteryFixtures.coffin.viewer.appearance}腰上别着那根棺钉，钉头上还沾着封尸的黑蜡。`,
  "dark-fantasy:crow-grave": `${crowGraveFixtures.graveyard.viewer.appearance}；拾骨钩挂在腰侧，钩尖被骨粉磨得发亮。`,
};

/** 收起来之后：把身上那件放回行李，人看起来是什么样。 */
export const gameBareAppearances: Record<string, string> = {
  "dark-fantasy:broken-bridge-inn":
    "只穿着贴身的旧衬衣，湿斗篷和围巾都收进了行李；领口空了出来，颈上留着一道被勒出的红痕，靴子上的泥干成了壳。",
  "dark-fantasy:bell-monastery":
    "灰白的皮露在空气里，锁骨上被锁链磨出的旧痕还在；裹尸布与断链都收进了行李，走路时只剩干涩的关节响。",
  "dark-fantasy:crow-grave":
    "骨粉围裙、拾骨袋和腰间的钩子都收进了行李，只剩一件贴身的粗布衬衣；指甲缝里的骨粉还在，脖子后面那块发黑的旧疤露了出来。",
};

/** 「记录」浮窗的 fixture：与状态同名，按剧本分开。 */
export const gameHistories: Record<string, Record<string, GameMessage[]>> = {
  "dark-fantasy:broken-bridge-inn": innHistory,
  "dark-fantasy:bell-monastery": bellMonasteryHistory,
  "dark-fantasy:crow-grave": crowGraveHistory,
};

/**
 * 一条顺位：计划由服务端算，这里只抄结果。
 *
 * `nextActors` / `worldTurnPending` 按「第一个还没走过账的槽位」折出来（`docs/action-order.md`），
 * 不手写，否则会与账自相矛盾。
 */
function orderFixture(
  id: string,
  entries: {
    actorId: string;
    actorName: string;
    agility?: number;
    control?: "agent" | "player";
    /** 这一遍走过了。 */
    acted?: boolean;
    /** 走过但没动手。 */
    empty?: boolean;
  }[],
): ActionOrder {
  const slots = entries.map((entry) => ({
    actorId: entry.actorId,
    actorName: entry.actorName,
    agility: entry.agility ?? 5,
    laneId: null,
    control: entry.control ?? ("agent" as const),
    alive: true,
    acted: entry.acted ?? false,
    empty: entry.empty ?? false,
  }));
  const next = slots.find((slot) => !slot.acted);
  return {
    layout: "line",
    id,
    status: "active",
    createdAt: "2026-01-02T10:00:00.000Z",
    completedAt: null,
    slots,
    gameClock: 0,
    gameVersion: 0,
    nextActors:
      next === undefined
        ? []
        : [
            {
              actorId: next.actorId,
              actorName: next.actorName,
              control: next.control,
              alive: next.alive,
              laneId: null,
            },
          ],
    worldTurnPending: slots.length > 0 && slots.every((slot) => slot.acted),
    stageTurns: [],
  };
}

/**
 * 一条 `lanes` 顺位：一车道一舞台，每条车道取第一个还没走过的人。
 *
 * 与 `orderFixture` 同一套折法，只是车道由 `stageId` 决定（`docs/action-order.md`）。
 */
function laneOrder(
  id: string,
  lanes: readonly {
    stageId: string;
    entries: readonly { actorId: string; actorName: string; acted?: boolean }[];
  }[],
): ActionOrder {
  const slots = lanes.flatMap((lane) =>
    lane.entries.map((entry) => ({
      actorId: entry.actorId,
      actorName: entry.actorName,
      agility: 5,
      laneId: lane.stageId,
      control: "agent" as const,
      alive: true,
      acted: entry.acted ?? false,
      empty: false,
    })),
  );
  const nextActors = lanes.flatMap((lane) => {
    const entry = lane.entries.find((candidate) => !(candidate.acted ?? false));
    return entry === undefined
      ? []
      : [
          {
            actorId: entry.actorId,
            actorName: entry.actorName,
            control: "agent" as const,
            alive: true,
            laneId: lane.stageId,
          },
        ];
  });
  return {
    layout: "lanes",
    id,
    status: "active",
    createdAt: "2026-01-02T10:00:00.000Z",
    completedAt: null,
    slots,
    gameClock: 0,
    gameVersion: 0,
    nextActors,
    worldTurnPending: slots.length > 0 && slots.every((slot) => slot.acted),
    stageTurns: [],
  };
}

export const gameOrders: Record<string, Record<string, ActionOrder | null>> = {
  "dark-fantasy:broken-bridge-inn": {
    // 玩家已经走过，所以轮到温娜。
    active: orderFixture("o-inn", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    // 轮到旅人：开局同一条顺位，第一格还没勾。
    ready: orderFixture("o-inn-ready", [
      { actorId: "t1", actorName: "无名旅人", control: "player" },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    changed: orderFixture("o-inn-changed", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜", acted: true },
      { actorId: "g1", actorName: "戈特" },
    ]),
    // 行囊塞满沿用同一条顺位：手牌多，回合与播放键不变。
    packed: orderFixture("o-inn-packed", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    named: orderFixture("o-inn-named", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    sameName: orderFixture("o-inn-same-name", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    // 灶房与后院：走路用掉了旅人的一步，下一位不在本舞台。
    kitchen: orderFixture("o-inn-kitchen", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    yard: orderFixture("o-inn-yard", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "温娜" },
      { actorId: "g1", actorName: "戈特" },
    ]),
    // 三个舞台各推一个人：本舞台那位是我叫得出名字的，另外两处只报 `??`。
    lanes: laneOrder("o-inn-lanes", [
      {
        stageId: "st1",
        entries: [
          { actorId: "t1", actorName: "无名旅人", acted: true },
          { actorId: "w1", actorName: "温娜" },
        ],
      },
      { stageId: "st2", entries: [{ actorId: "k1", actorName: "烧火的伙计" }] },
      { stageId: "st3", entries: [{ actorId: "y1", actorName: "看院子的" }] },
    ]),
  },
  "dark-fantasy:bell-monastery": {
    // 只有自己一个人：轮到谁都是自己。
    coffin: orderFixture("o-bell", [{ actorId: "n1", actorName: "无名者", control: "player" }]),
    graveyard: orderFixture("o-bell-grave", [
      { actorId: "n1", actorName: "无名者", control: "player", acted: true },
      { actorId: "o1", actorName: "未命名者", acted: true },
      { actorId: "c1", actorName: "未命名者" },
      { actorId: "b1", actorName: "未命名者" },
    ]),
  },
  "dark-fantasy:crow-grave": {
    // 顺位表按卡面写：卡尔还是未命名展示，且还没走过。
    graveyard: orderFixture("o-crow", [
      { actorId: "a1", actorName: "拾骨人伊莱", control: "player", acted: true },
      { actorId: "a2", actorName: "未命名者" },
    ]),
    watchtower: orderFixture("o-crow-tower", [
      { actorId: "a1", actorName: "拾骨人伊莱", control: "player" },
    ]),
    // 收束：只剩自己那一格。
    cellar: orderFixture("o-crow-cellar", [
      { actorId: "a1", actorName: "拾骨人伊莱", control: "player" },
    ]),
  },
};

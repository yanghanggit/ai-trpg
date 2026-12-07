import type { ActionOrder } from "../../features/action-order/useActionOrder";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { bellMonasteryFixtures, bellMonasteryHistory } from "./bellMonastery";
import { innFixtures, innHistory } from "./brokenBridgeInn";
import { equipmentSlots } from "./slots";

/**
 * 局内页的 fixture：都是完整的观看者投影。
 *
 * 形状来自生成契约（`ActorView`），所以字段少了、可空性错了都在编译期发现——
 * 这正是 mock 与真数据共用一份契约的意思。
 */
const game = {
  id: "6f1c4f43-0000-4000-8000-00000000c001",
  name: "鸦葬岗的夜",
  slug: "crow-run-1",
  status: "active" as const,
  version: 19,
  contentVersion: "crow-grave.v3",
};

const viewer = {
  actorId: "a1",
  signatureId: "s1",
  name: "拾骨人伊莱",
  appearance: "裹着旧斗篷的人，手上全是骨粉",
  concealed: false,
  appearanceStale: false,
  hp: 9,
  stats: [
    { key: "maxHp", label: "最大生命", value: 12 },
    { key: "strength", label: "力量", value: 4 },
    { key: "wisdom", label: "智慧", value: 1 },
    { key: "agility", label: "敏捷", value: 3 },
  ],
  // 手里那把钩子 5 点伤害 + 力量 4；没穿护甲。
  finals: [
    { key: "damage", label: "伤害", value: 9 },
    { key: "block", label: "格挡", value: 0 },
  ],
  items: [
    {
      name: "拾骨钩",
      kind: "weapon",
      kindLabel: "武器",
      reads: [{ label: "伤害", value: 5 }],
      description: "弯钩磨得发亮，柄上缠着旧布条",
      // 拿在手上：挥击这类动作由它借出来。
      wearableSlot: { key: "weapon" as const, label: "武器" },
      wornSlot: { key: "weapon" as const, label: "武器" },
    },
    {
      name: "旧骨哨",
      kind: "accessory",
      kindLabel: "饰品",
      reads: [],
      description: "吹起来像鸟叫",
      wearableSlot: { key: "accessory" as const, label: "饰品" },
    },
    {
      name: "半截蜡烛",
      kind: "consumable",
      kindLabel: "消耗品",
      reads: [],
      description: "还能烧一个时辰",
    },
    {
      name: "锈铁扣",
      kind: "material",
      kindLabel: "材料",
      reads: [],
      description: "不知道从哪件衣服上掉下来的",
    },
    {
      name: "塔门钥匙",
      kind: "valuable",
      kindLabel: "贵重品",
      reads: [],
      description: "铜的，齿口磨平了一半",
    },
  ],
  equipmentSlots,
};

export const crowGraveFixtures = {
  /** 局中：有锚点、有同伴、有日志、有两个出口。 */
  active: {
    game,
    messageCursor: 17,
    viewer,
    stage: {
      id: "st1",
      name: "鸦葬岗",
      environment: "坡地上插满木杆，风一过，挂在上面的东西一起响。",
      anchors: [
        {
          key: "pole",
          label: "最高的木杆",
          description: "杆上挂着褪色的布条",
          items: [
            {
              name: "旧骨哨",
              kind: "accessory",
              kindLabel: "饰品",
              reads: [],
              description: "吹起来像鸟叫",
            },
          ],
        },
        { key: "pit", label: "新挖的坑", items: [] },
      ],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          token: "#1",
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          self: true,
          alive: true,
        },
        {
          actorId: "a2",
          signatureId: "s2",
          token: "#2",
          name: "收尸人卡尔",
          appearance: "浸过石灰的粗布围裙上结着黑蜡与骨渣；左眼被一块黑蜡封住",
          self: false,
          alive: true,
        },
      ],
      exits: [
        { stageId: "st2", name: "守夜塔", ref: "#4" },
        { stageId: "st3", name: "封尸窖", ref: "#5" },
      ],
      sealedExits: [],
    },
    names: [
      {
        name: "收尸人卡尔",
        token: "#2",
        form: "人类:瘦高，左眼被蜡封住",
        source: "content",
        learnedAt: null,
      },
      {
        name: "塔下那个人",
        token: "#8",
        form: "人类:浸过石灰的粗布围裙",
        source: "self",
        learnedAt: "鸦葬岗",
      },
    ],
    visitedStages: [
      { stageId: "st1", name: "鸦葬岗" },
      { stageId: "st2", name: "守夜塔" },
    ],
  },

  /** 刚开局：没有同伴、没有历史，渲染空态。 */
  fresh: {
    game: { ...game, name: "未命名的一局", slug: "mock-fresh", version: 0 },
    // 一条事件都还没有。
    messageCursor: 0,
    viewer,
    stage: {
      id: "st9",
      name: "墓园",
      environment: "矮墙围着一片斜坡，草刚被雨压平。",
      anchors: [],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          token: "#1",
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          self: true,
          alive: true,
        },
      ],
      exits: [{ stageId: "st1", name: "鸦葬岗", ref: "#2" }],
      sealedExits: [],
    },
    names: [],
    visitedStages: [{ stageId: "st9", name: "墓园" }],
  },

  /** 收束：出口封上、同伴已死、自己隐匿。 */
  sealed: {
    game: { ...game, name: "封尸窖的尽头", slug: "mock-sealed", status: "closed", version: 63 },
    messageCursor: 2,
    viewer: { ...viewer, concealed: true },
    stage: {
      id: "st3",
      name: "封尸窖",
      environment: "石台上摞着封好的尸体，地面往下渗水。",
      anchors: [
        { key: "slab", label: "石台", description: "台面刻着名字，最新那个还没刻完", items: [] },
      ],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          token: "#1",
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          self: true,
          alive: true,
        },
        {
          actorId: "a2",
          signatureId: "s2",
          token: "#2",
          name: "收尸人卡尔",
          appearance: "倒在石台边，围裙上的黑蜡被血冲开了一半",
          self: false,
          alive: false,
        },
      ],
      exits: [],
      sealedExits: [{ stageId: "st1", name: "鸦葬岗" }],
    },
    names: [],
    visitedStages: [
      { stageId: "st1", name: "鸦葬岗" },
      { stageId: "st3", name: "封尸窖" },
    ],
  },
} satisfies Record<string, GameView>;

export type CrowGraveState = keyof typeof crowGraveFixtures;

/** 「记录」浮窗的 fixture：与页面状态同名，打开时按状态给一条流。 */
export const crowGraveHistory: Record<CrowGraveState, GameMessage[]> = {
  // 17 条：侧板只有一屏高，这个量能真的上下滚一滚。
  //
  // 词表照真实事件流：`kind` 是动作名与舞台变化那几类，没有「记忆类别」混进来；
  // 内容是上帝视角（第三人称、真名），所以要读第二人称的东西应该在记忆里，不在这。
  active: [
    message(1, "environment_change", "鸦葬岗的夜开始了。坡上的木杆在风里响。"),
    message(2, "environment_change", "风把木杆上的布条吹得笔直，指向坡下。"),
    message(3, "say", "收尸人卡尔对拾骨人伊莱说：「今晚别往窖里去。」", {
      sourceActorId: "a2",
      targetActorId: "a1",
    }),
    message(4, "move", "收尸人卡尔把一具尸体拖到坑边。", { sourceActorId: "a2" }),
    message(5, "move", "拾骨人伊莱走到最高的木杆底下。", { sourceActorId: "a1" }),
    message(6, "environment_change", "坑底有东西在动，细看是水在渗。"),
    message(7, "say", "收尸人卡尔对拾骨人伊莱说：「拾骨的，帮我把绳子解开。」", {
      sourceActorId: "a2",
      targetActorId: "a1",
    }),
    message(8, "wait", "拾骨人伊莱留在原地，继续观察四周。", { sourceActorId: "a1" }),
    message(9, "move", "鸦猎薇拉从塔门那边过来。", { sourceActorId: "a3" }),
    message(10, "whisper", "鸦猎薇拉对拾骨人伊莱耳语：他今晚挖的是第四个。", {
      sourceActorId: "a3",
      targetActorId: "a1",
    }),
    message(11, "pickup", "拾骨人伊莱从最高的木杆上拾取了旧骨哨。", { sourceActorId: "a1" }),
    message(12, "environment_change", "雾从坡下的石阶那边漫上来，先湿了脚背。"),
    message(13, "wait", "收尸人卡尔留在原地，继续观察四周。", { sourceActorId: "a2" }),
    message(14, "say", "鸦猎薇拉对收尸人卡尔说：「数到五，雾就到腰了。」", {
      sourceActorId: "a3",
      targetActorId: "a2",
    }),
    message(15, "world_notification", "夜往深里走了一层。"),
    message(16, "equip", "拾骨人伊莱穿上了旧骨哨（饰品）。", { sourceActorId: "a1" }),
    message(17, "appearance", "拾骨人伊莱的可见外观变了：颈上多了一枚磨白的骨哨。", {
      sourceActorId: "a1",
    }),
  ],
  fresh: [],
  sealed: [
    message(1, "move", "封尸窖的铁闸门落了下来。", { stageId: "st3" }),
    message(2, "appearance", "拾骨人伊莱的可见外观变了：斗篷下摆结着泥，脸藏在兜帽里。", {
      stageId: "st3",
      sourceActorId: "a1",
    }),
  ],
};

/**
 * 剧本 → 这个剧本在局内页上的样子。
 *
 * 键就是 `apps/server/seeds/index.ts` 里的内容包名：入口页的「内容包」下拉、目录里的分组、
 * 局内页的数据都读这一份，所以加一个剧本只加数据，不动流程。第一个状态是建局后的默认状态。
 */
export const gameVariants: Record<string, Record<string, GameView>> = {
  "dark-fantasy:broken-bridge-inn": innFixtures,
  "dark-fantasy:bell-monastery": bellMonasteryFixtures,
  "dark-fantasy:crow-grave": crowGraveFixtures,
};

/**
 * 穿脱的两段手写外观：穿上之后一段，收起来之后一段。
 *
 * 正式的这两段是模型按「形态 + 穿戴 + 记忆」生成的，mock 没有模型，就各写一句顶上。
 * 两段必须是**两句话**，不能拿开局那段当「收起来之后」——换下原本穿在身上的东西时，
 * 文本要是没变，卡上就不会冒泡泡，而穿脱在 mock 里正是要演这件事。
 *
 * 炉厅那一局有现成的换装之后（`changed`），直接抄它，免得两处说法不一样。
 */
export const gameDressedAppearances: Record<string, string> = {
  "dark-fantasy:broken-bridge-inn": innFixtures.changed.viewer.appearance,
  "dark-fantasy:bell-monastery": `${bellMonasteryFixtures.active.viewer.appearance}腰上别着那根棺钉，钉头上还沾着封尸的黑蜡。`,
  "dark-fantasy:crow-grave": `${crowGraveFixtures.active.viewer.appearance}；拾骨钩挂在腰侧，钩尖被骨粉磨得发亮。`,
};

/** 收起来之后：把身上那件放回行李，人看起来是什么样。 */
export const gameBareAppearances: Record<string, string> = {
  "dark-fantasy:broken-bridge-inn":
    "只穿着贴身的旧衬衣，湿斗篷和围巾都收进了行李；领口空了出来，颈上留着一道被勒出的红痕，靴子上的泥干成了壳。",
  "dark-fantasy:bell-monastery":
    "灰白的皮露在空气里，锁骨上被锁链磨出的旧痕还在；裹尸布与断链都收进了行李，走路时只剩干涩的关节响。",
  "dark-fantasy:crow-grave": "裹着旧斗篷的人，手上全是骨粉；腰间空着，钩子收回了行李。",
};

/** 「记录」浮窗的 fixture：与状态同名，按剧本分开——两个剧本说的是两局不同的事。 */
export const gameHistories: Record<string, Record<string, GameMessage[]>> = {
  "dark-fantasy:broken-bridge-inn": innHistory,
  "dark-fantasy:bell-monastery": bellMonasteryHistory,
  "dark-fantasy:crow-grave": crowGraveHistory,
};

/**
 * 一条顺位：计划由服务端按敏捷算，这里只抄结果。
 *
 * `nextActor` 与 `worldPending` 不手写，按服务端的口径折出来：**第一个还没走过账的槽位**
 * （`docs/action-order.md`）。手写一个「轮到第 2 位」很容易与账自相矛盾——那样点播放的第一步就不对了。
 */
function seatOrder(
  id: string,
  seats: {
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
  const slots = seats.map((seat) => ({
    actorId: seat.actorId,
    actorName: seat.actorName,
    agility: seat.agility ?? 5,
    laneId: null,
    control: seat.control ?? ("agent" as const),
    alive: true,
    acted: seat.acted ?? false,
    empty: seat.empty ?? false,
  }));
  const next = slots.find((slot) => !slot.acted);
  return {
    strategy: "line",
    id,
    status: "active",
    createdAt: "2026-01-02T10:00:00.000Z",
    completedAt: null,
    slots,
    clock: 0,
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
    worldPending: slots.length > 0 && slots.every((slot) => slot.acted),
    stages: [],
  };
}

export const gameOrders: Record<string, Record<string, ActionOrder | null>> = {
  "dark-fantasy:broken-bridge-inn": {
    // 玩家已经走过，所以轮到掌柜的——不是开局那一瞬（那时谁都没走过，该轮到位列第一的人）。
    active: seatOrder("o-inn", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "掌柜的" },
      { actorId: "g1", actorName: "盐贩子" },
    ]),
    changed: seatOrder("o-inn-changed", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "掌柜的", acted: true },
      { actorId: "g1", actorName: "盐贩子" },
    ]),
    // 行囊塞满那一档沿用同一条顺位：手牌多，但回合、播放键都不变。
    packed: seatOrder("o-inn-packed", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "掌柜的" },
      { actorId: "g1", actorName: "盐贩子" },
    ]),
    // 灶房与后院那两档：走路用掉了旅人的一步，顺位接着往下走，下一位不在本舞台。
    kitchen: seatOrder("o-inn-kitchen", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "掌柜的" },
      { actorId: "g1", actorName: "盐贩子" },
    ]),
    yard: seatOrder("o-inn-yard", [
      { actorId: "t1", actorName: "无名旅人", control: "player", acted: true },
      { actorId: "w1", actorName: "掌柜的" },
      { actorId: "g1", actorName: "盐贩子" },
    ]),
  },
  "dark-fantasy:bell-monastery": {
    // 只有自己一个人：轮到谁都是自己，播放一按就停。
    active: seatOrder("o-bell", [{ actorId: "n1", actorName: "无名者", control: "player" }]),
    graveyard: seatOrder("o-bell-grave", [
      { actorId: "n1", actorName: "无名者", control: "player", acted: true },
      { actorId: "o1", actorName: "#8", acted: true },
      { actorId: "c1", actorName: "#9" },
      { actorId: "b1", actorName: "#10" },
    ]),
  },
  "dark-fantasy:crow-grave": {
    active: seatOrder("o-crow", [
      { actorId: "a1", actorName: "拾骨人伊莱", control: "player", acted: true },
      { actorId: "a2", actorName: "收尸人卡尔" },
    ]),
    sealed: seatOrder("o-crow-sealed", [
      { actorId: "a1", actorName: "拾骨人伊莱", control: "player" },
    ]),
  },
};

/** mock 里有数据的剧本名：入口页拿它当内容包列表，避免选了没有数据的包。 */
export const mockPackNames = Object.keys(gameVariants);

/**
 * 事件流的一行：只写有变化的部分，其余按「发生在鸦葬岗、公开、无人称」补齐。
 *
 * 这样加一条等于加一行，而不用把 9 个字段抄一遍。
 */
function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `m${sequence}`,
    sequence,
    clock: sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content,
    createdAt: `2026-01-02T10:${String(sequence).padStart(2, "0")}:00.000Z`,
    ...extra,
  };
}

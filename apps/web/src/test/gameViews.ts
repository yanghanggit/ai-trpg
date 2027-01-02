import type { GameMessage } from "../features/games/useGameMessages";
import type { GameView } from "../features/games/useGameView";
import { equipmentSlots, selfSheet, sheetFixture } from "./sheetFixtures";
import { knownWorldOf } from "./worldFixture";

/**
 * 页面取景用的投影：与任何剧本无关。
 *
 * 给排版与交互用例一份有区域、有同伴、有手牌、有几十条记录的素材；剧本的样子以
 * `src/mock/fixtures/` 为准。形状来自生成契约（`ActorView`）。
 */

/** 事件流的一行：只写有变化的部分，其余字段按公开、无人称、发生在鸦葬岗补齐。 */
function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `m${sequence}`,
    sequence,
    turnClock: sequence,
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
  form: "人类:瘦高，指节粗大，指甲缝里嵌着骨粉。",
  concealed: false,
  statusEffects: [],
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
      itemSeq: 1,
      name: "拾骨钩",
      kind: "weapon",
      kindLabel: "武器",
      reads: [{ label: "伤害", value: 5 }],
      look: "弯钩磨得发亮，柄上缠着旧布条",
      // 拿在手上：挥击这类动作由它借出来。
      wearableSlot: { key: "weapon" as const, label: "武器" },
      wornSlot: { key: "weapon" as const, label: "武器" },
    },
    {
      itemSeq: 2,
      name: "旧骨哨",
      kind: "accessory",
      kindLabel: "饰品",
      reads: [],
      look: "吹起来像鸟叫",
      wearableSlot: { key: "accessory" as const, label: "饰品" },
    },
    {
      itemSeq: 3,
      name: "半截蜡烛",
      kind: "consumable",
      kindLabel: "消耗品",
      reads: [],
      look: "还能烧一个时辰",
    },
    {
      itemSeq: 4,
      name: "锈铁扣",
      kind: "material",
      kindLabel: "材料",
      reads: [],
      look: "不知道从哪件衣服上掉下来的",
    },
    {
      itemSeq: 5,
      name: "塔门钥匙",
      kind: "special",
      kindLabel: "特殊道具",
      reads: [],
      look: "铜的，齿口磨平了一半",
    },
  ],
  equipmentSlots,
};

/** 测试用的一小块世界：名字与序号是定数，通道表照夹具里已有的出口写。 */
const WORLD_STAGES = {
  st1: { name: "鸦葬岗", stageSeq: 2, displayLabel: "鸦葬岗" },
  st2: { name: "守夜塔", stageSeq: 4, displayLabel: "守夜塔" },
  st3: { name: "封尸窖", stageSeq: 5, displayLabel: "封尸窖" },
  st9: { name: "墓园", stageSeq: 1, displayLabel: "墓园" },
} as const;

const WORLD_PASSAGES = [
  ["st1", "st2", "open"],
  ["st2", "st1", "open"],
  ["st1", "st3", "open"],
  ["st3", "st1", "open"],
] as const;

/** 收束那一屏：封尸窖这一头封上了，而鸦葬岗是去过的，所以那条路还摆在图上。 */
const SEALED_PASSAGES = [
  ["st1", "st2", "open"],
  ["st2", "st1", "open"],
  ["st3", "st1", "sealed"],
] as const;

const worldOf = (
  visited: { stageId: string; headcount: number }[],
  passages: readonly (readonly [string, string, "open" | "sealed"])[] = WORLD_PASSAGES,
) => knownWorldOf({ stages: WORLD_STAGES, visited, passages });

export const gameViewFixtures = {
  /** 局中：有区域、有同伴、有日志、有两个出口。 */
  active: {
    game,
    messageCursor: 17,
    viewer,
    stage: {
      id: "st1",
      stageSeq: 2,
      name: "鸦葬岗",
      environment: "坡地上插满木杆，风一过，挂在上面的东西一起响。",
      zones: [
        {
          key: "pole",
          name: "最高的木杆",
          situation: "杆上挂着褪色的布条",
          items: [
            {
              itemSeq: 6,
              name: "旧骨哨",
              kind: "accessory",
              kindLabel: "饰品",
              reads: [],
              look: "吹起来像鸟叫",
            },
          ],
        },
        {
          key: "pit",
          name: "新挖的坑",
          situation: "新挖的土坑，坑沿堆着湿泥。",
          items: [],
        },
      ],
      gates: [
        {
          key: "tower-door",
          name: "塔门",
          situation: "门锁着，锁孔里塞着黑蜡。",
          items: [
            {
              itemSeq: 8,
              name: "塔门门板",
              kind: "scenery",
              kindLabel: "布景",
              reads: [],
              look: "北墙上锁着的木门，锁孔塞着黑蜡",
            },
          ],
          passages: [
            {
              stageId: "st2",
              stageSeq: 4,
              name: "守夜塔",
              displayLabel: "守夜塔",
              passage: "open" as const,
            },
          ],
        },
        {
          key: "wall-gap",
          name: "石缝",
          situation: "石壁上一道被灰泥抹过的缝。",
          items: [],
          passages: [
            {
              stageId: "st3",
              stageSeq: 5,
              name: null,
              displayLabel: "未探明地点",
              passage: "sealed" as const,
            },
          ],
        },
      ],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          signatureSeq: 1,
          unnamed: false,
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          form: "人类:瘦高，指节粗大，指甲缝里嵌着骨粉。",
          self: true,
          alive: true,
          sheet: selfSheet(viewer),
        },
        {
          actorId: "a2",
          signatureId: "s2",
          signatureSeq: 2,
          unnamed: false,
          name: "收尸人卡尔",
          appearance: "浸过石灰的粗布围裙上结着黑蜡与骨渣；左眼被一块黑蜡封住",
          form: "人类:瘦小，左眼被一块黑蜡封住。",
          self: false,
          alive: true,
          // 穿着一件：调试面板要能画出槽里的卡。
          sheet: sheetFixture({
            items: [
              {
                itemSeq: 7,
                name: "石灰围裙",
                kind: "armor",
                kindLabel: "护甲",
                reads: [{ label: "格挡", value: 1 }],
                look: "浸过石灰的粗布围裙，结着黑蜡与骨渣。",
                wearableSlot: { key: "armor", label: "护甲" },
                wornSlot: { key: "armor", label: "护甲" },
              },
            ],
            // 一条看得见、一条看不见：面板只画看得见的那条。
            statusEffects: [
              {
                key: "chalk-dust",
                name: "石灰粉",
                content: "袖口一抖就落下一层白灰，落在皮肤上像细小的虫在爬。",
                duration: 2,
                appearance: "围裙上落了一层白灰，袖口一动就往下掉。",
                mode: "static",
                participatesInAppearance: true,
                stats: [{ label: "敏捷", value: -1 }],
                turnReads: [],
              },
              {
                key: "old-wound",
                name: "暗伤",
                content: "肋下的旧伤在发热，只有他自己按得到。",
                duration: -1,
                mode: "static",
                participatesInAppearance: false,
                stats: [],
                turnReads: [],
              },
            ],
          }),
        },
      ],
      exits: [
        // 守夜塔走过，所以有名字；封尸窖还没去过，只有展示占位。
        { stageId: "st2", name: "守夜塔", stageSeq: 4, displayLabel: "守夜塔", headcount: 0 },
        { stageId: "st3", name: null, stageSeq: 5, displayLabel: "未探明地点", headcount: null },
      ],
      sealedExits: [],
    },
    names: [
      {
        name: "收尸人卡尔",
        note: "",
        signatureSeq: 2,
        form: "人类:瘦高，左眼被蜡封住",
        source: "content",
        learnedAt: null,
      },
      {
        name: "塔下那个人",
        note: "披着粗布围裙，说话带石灰味",
        signatureSeq: 8,
        form: "人类:浸过石灰的粗布围裙",
        source: "self",
        learnedAt: "鸦葬岗",
      },
    ],
    knownWorld: worldOf([
      { stageId: "st1", headcount: 0 },
      { stageId: "st2", headcount: 0 },
    ]),
  },

  /** 刚开局：没有同伴、没有历史，渲染空态。 */
  fresh: {
    game: { ...game, name: "未命名的一局", slug: "mock-fresh", version: 0 },
    // 一条事件都还没有。
    messageCursor: 0,
    viewer,
    stage: {
      id: "st9",
      stageSeq: 1,
      name: "墓园",
      environment: "矮墙围着一片斜坡，草刚被雨压平。",
      zones: [],
      gates: [],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          signatureSeq: 1,
          unnamed: false,
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          form: "人类:瘦高，指节粗大，指甲缝里嵌着骨粉。",
          self: true,
          alive: true,
          sheet: selfSheet(viewer),
        },
      ],
      exits: [
        { stageId: "st1", name: "鸦葬岗", stageSeq: 2, displayLabel: "鸦葬岗", headcount: 0 },
      ],
      sealedExits: [],
    },
    names: [],
    knownWorld: worldOf([{ stageId: "st9", headcount: 0 }]),
  },

  /** 收束：出口封上、同伴已死、自己隐匿。 */
  sealed: {
    game: { ...game, name: "封尸窖的尽头", slug: "mock-sealed", status: "closed", version: 63 },
    messageCursor: 2,
    viewer: { ...viewer, concealed: true },
    stage: {
      id: "st3",
      stageSeq: 5,
      name: "封尸窖",
      environment: "石台上摞着封好的尸体，地面往下渗水。",
      zones: [
        {
          key: "slab",
          name: "石台",
          situation: "台面刻着名字，最新那个还没刻完",
          items: [],
        },
      ],
      gates: [],
      actors: [
        {
          actorId: "a1",
          signatureId: "s1",
          signatureSeq: 1,
          unnamed: false,
          name: "拾骨人伊莱",
          appearance: "裹着旧斗篷的人，手上全是骨粉",
          form: "人类:瘦高，指节粗大，指甲缝里嵌着骨粉。",
          self: true,
          alive: true,
          sheet: selfSheet({ ...viewer, concealed: true }),
        },
        {
          actorId: "a2",
          signatureId: "s2",
          signatureSeq: 2,
          unnamed: false,
          name: "收尸人卡尔",
          appearance: "倒在石台边，围裙上的黑蜡被血冲开了一半",
          form: "人类:瘦小，左眼被一块黑蜡封住。",
          self: false,
          alive: false,
          sheet: sheetFixture({ hp: 0 }),
        },
      ],
      exits: [],
      sealedExits: [{ stageId: "st1", stageSeq: 2, name: "鸦葬岗" }],
    },
    names: [],
    knownWorld: worldOf(
      [
        { stageId: "st1", headcount: 0 },
        { stageId: "st3", headcount: 0 },
      ],
      SEALED_PASSAGES,
    ),
  },
} satisfies Record<string, GameView>;

export type GameViewState = keyof typeof gameViewFixtures;

/** 「记录」浮窗的 fixture：与页面状态同名，打开时按状态给一条流。 */
export const gameViewHistory: Record<GameViewState, GameMessage[]> = {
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

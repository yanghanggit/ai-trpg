import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { equipmentSlots, selfSheet, sheetFixture } from "../../test/sheetFixtures";
import { knownWorldOf } from "../../test/worldFixture";

/**
 * 鸦葬岗（`dark-fantasy:crow-grave`）的观看者投影；内容层在
 * `apps/server/seeds/dark-fantasy/crow-grave.ts`。
 *
 * 按伊莱的认知给：不认识的人只有未命名展示，隐匿者不在卡面上。
 */

const game = {
  id: "6f1c4f43-0000-4000-8000-00000000c001",
  name: "鸦葬岗的故事",
  slug: "mock-crow-grave",
  status: "active" as const,
  version: 4,
  contentVersion: "crow-grave.v7",
};

const viewer = {
  actorId: "a1",
  signatureId: "s1",
  name: "拾骨人伊莱",
  appearance:
    "粗布外衣上结着骨粉与蜡，左肩挂着一只补过三次的骨袋，袋口露出半截麻绳；脖子后面有一块发黑的旧疤。手指关节粗大，指甲缝里嵌着洗不掉的骨粉。",
  form: "人类:瘦高，指节粗大，指甲缝里嵌着洗不掉的骨粉。",
  concealed: false,
  statusEffects: [],
  hp: 20,
  stats: [
    { key: "maxHp", label: "最大生命", value: 20 },
    { key: "strength", label: "力量", value: 10 },
    { key: "wisdom", label: "智慧", value: 4 },
    { key: "agility", label: "敏捷", value: 6 },
  ],
  finals: [
    { key: "damage", label: "伤害", value: 15 },
    { key: "block", label: "格挡", value: 3 },
  ],
  items: [
    {
      itemSeq: 1,
      name: "拾骨钩",
      kind: "weapon",
      kindLabel: "武器",
      reads: [{ label: "伤害", value: 5 }],
      look: "一截弯成钩的旧铁，柄上缠着麻绳；钩尖磨得发亮，专用来从骨缝里把骨头勾出来。",
      wearableSlot: { key: "weapon" as const, label: "武器" },
      wornSlot: { key: "weapon" as const, label: "武器" },
    },
    {
      itemSeq: 2,
      name: "骨粉围裙",
      kind: "armor",
      kindLabel: "护甲",
      reads: [{ label: "格挡", value: 3 }],
      look: "粗布围裙上结着一层骨粉与蜡，前襟硬得像块板；挡不住刀，但能挡住溅起来的骨渣。",
      wearableSlot: { key: "armor" as const, label: "护甲" },
      wornSlot: { key: "armor" as const, label: "护甲" },
    },
    {
      itemSeq: 3,
      name: "拾骨袋",
      kind: "accessory",
      kindLabel: "饰品",
      reads: [],
      look: "一只补过三次的粗布袋，袋口用麻绳收着，里面积着骨粉和碎蜡。",
      wearableSlot: { key: "accessory" as const, label: "饰品" },
      wornSlot: { key: "accessory" as const, label: "饰品" },
    },
  ],
  equipmentSlots,
};

function self(appearance: string) {
  return {
    actorId: "a1",
    signatureId: "s1",
    signatureSeq: 1,
    unnamed: false,
    name: "拾骨人伊莱",
    appearance,
    form: "人类:瘦高，指节粗大，指甲缝里嵌着洗不掉的骨粉。",
    self: true,
    alive: true,
    sheet: selfSheet(viewer),
  };
}

function corpseMan(alive: boolean, appearance: string) {
  return {
    actorId: "a2",
    signatureId: "s2",
    signatureSeq: 2,
    unnamed: true,
    name: "未命名者",
    appearance,
    form: "人类:瘦小，左眼被一块黑蜡封住，右眼白得发亮。",
    self: false,
    alive,
    sheet: sheetFixture({ hp: alive ? 14 : 0 }),
  };
}

const karlAppearance =
  "浸过石灰的粗布围裙上结着黑蜡与骨渣，肩带被汗浸得发黑；腰间挂着一串骨牌，走路时互相碰撞，发出干燥的响声。左眼被一块黑蜡封住，右眼白得发亮，看人时像在辨认一件旧工具。";

/** 鸦葬岗这几座舞台的定数：名字与序号。 */
const STAGES = {
  "st-graveyard": { name: "鸦葬岗", stageSeq: 4, displayLabel: "鸦葬岗" },
  "st-plague-cellar": { name: "封尸窖", stageSeq: 6, displayLabel: "封尸窖" },
  "st-watchtower": { name: "守夜塔", stageSeq: 7, displayLabel: "守夜塔" },
  "st-river-ford": { name: "河谷栈道", stageSeq: 8, displayLabel: "河谷栈道" },
} as const;

/** 通道表照种子的方向写：两条通道都只从封着的那一头看得见，回头那一趟是通的。 */
const PASSAGES = [
  ["st-graveyard", "st-watchtower", "sealed"],
  ["st-watchtower", "st-graveyard", "open"],
  ["st-graveyard", "st-plague-cellar", "sealed"],
  ["st-plague-cellar", "st-graveyard", "open"],
  ["st-watchtower", "st-river-ford", "sealed"],
] as const;

/** 一屏的已知世界：封着的通道要那头也去过才摆上来。 */
const worldOf = (visited: { stageId: string; headcount: number }[]) =>
  knownWorldOf({ stages: STAGES, visited, passages: PASSAGES });

export const crowGraveFixtures = {
  /** 开局：两条边都封着。 */
  graveyard: {
    game,
    messageCursor: 5,
    viewer,
    stage: {
      id: "st-graveyard",
      stageSeq: 4,
      name: "鸦葬岗",
      environment:
        "鸦葬岗建在坡上，塌了半边的石墙围着一片高低不平的坟包；石灰在枯草上结出白斑，墓碑大多只剩半截。北侧嵌着一扇木门，西侧石壁前立着锁石，中庭土里陷着尸车，坡上有一座新坟；坡下的石阶塌了半边，断口下全是雾，走不通。风掠过坟头，乌鸦在石墙与枯枝间起落，天色压得很低。",
      anchors: [
        {
          key: "tower-door",
          name: "塔门",
          look: "鸦葬岗北侧一扇锁着的木门，门板上钉着鸦形铁片，锁孔里塞着黑蜡。",
          description: "锁孔周围的木头比门板新，原来的锁被起下来换过一次。",
          items: [],
          passages: [
            {
              stageId: "st-watchtower",
              stageSeq: 7,
              name: null,
              displayLabel: "未探明地点",
              passage: "sealed" as const,
            },
          ],
        },
        {
          key: "lock-stone",
          name: "锁石",
          look: "西侧石壁前一块半人高的锁石，石面凿着一道凹槽；石后的墙面被灰泥抹过，缝里渗出湿气。",
          description: "锁石是整块青石运来的，底下没有砌基座。",
          items: [],
          passages: [
            {
              stageId: "st-plague-cellar",
              stageSeq: 6,
              name: null,
              displayLabel: "未探明地点",
              passage: "sealed" as const,
            },
          ],
        },
        {
          key: "corpse-cart",
          name: "尸车",
          look: "中庭土里陷着一辆塌了轮子的尸车，车斗里卡着一根铁钉。",
          description: "车辕是被人锯断的，断口埋在土里。",
          items: [
            {
              itemSeq: 4,
              name: "窖钉",
              kind: "valuable",
              kindLabel: "贵重品",
              reads: [],
              look: "一根小臂长的铁钉，钉头铸成鸦形；尾端比锁石上的凹槽细半寸，钉身被石灰磨得发亮。",
            },
          ],
          passages: [],
        },
        {
          key: "new-grave",
          name: "新坟",
          look: "坡上一座新培的土坟，坟前插着一块没写字的木牌。",
          description: "木牌是背对着插的，字刻在朝向土的那一面。",
          items: [],
          passages: [],
        },
      ],
      actors: [self(viewer.appearance), corpseMan(true, karlAppearance)],
      // 两条边都封着，且伊莱不知道它们存在。
      exits: [],
      sealedExits: [],
    },
    names: [],
    knownWorld: worldOf([{ stageId: "st-graveyard", headcount: 0 }]),
  },

  /** 塔门开后。 */
  watchtower: {
    game: { ...game, version: 11 },
    messageCursor: 8,
    viewer,
    stage: {
      id: "st-watchtower",
      stageSeq: 7,
      name: "守夜塔",
      environment:
        "塔里全是灰，木梯在脚下发颤；空气里混着陈年的烟灰味，楼板缝里能看见坡下的鸦葬岗，雾从河谷漫上来。梁上垂着点火用的绳索，北墙嵌着塔门内侧，塔顶的平台上摆着一口铁火盆，灰白的天光从塔顶漏进来。",
      anchors: [
        {
          key: "fire-basin",
          name: "火盆",
          look: "塔顶的铁火盆，盆底积着冷灰，旁边堆着几束干芦苇。",
          description: "火盆底下的楼板砌着一层防火的石板。",
          items: [],
          passages: [],
        },
        {
          key: "fire-rope",
          name: "火绳",
          look: "梁下垂下来的一根粗绳，绳头结着黑蜡。",
          items: [],
          passages: [],
        },
        {
          key: "tower-door-inside",
          name: "塔门内侧",
          look: "北墙上的塔门背面，门板钉着鸦形铁片，门闩上结着黑蜡。",
          description: "门闩挂在外侧，里面只有一道顶木杠的槽。",
          items: [],
          passages: [
            {
              stageId: "st-graveyard",
              stageSeq: 4,
              name: "鸦葬岗",
              displayLabel: "鸦葬岗",
              passage: "open" as const,
            },
          ],
        },
      ],
      actors: [self(viewer.appearance)],
      exits: [
        {
          stageId: "st-graveyard",
          name: "鸦葬岗",
          stageSeq: 4,
          displayLabel: "鸦葬岗",
          headcount: 0,
        },
      ],
      // 河谷那条栈道塌了半截：塔上看得见，走过去不行。
      sealedExits: [{ stageId: "st-river-ford", stageSeq: 8, name: "河谷栈道" }],
    },
    names: [],
    knownWorld: worldOf([
      { stageId: "st-graveyard", headcount: 0 },
      { stageId: "st-watchtower", headcount: 0 },
      // 塔上看过的那条栈道：认得，过不去。
      { stageId: "st-river-ford", headcount: 0 },
    ]),
  },

  /** 收束。 */
  cellar: {
    game: {
      ...game,
      name: "封尸窖的尽头",
      slug: "mock-crow-cellar",
      status: "closed",
      version: 40,
    },
    messageCursor: 5,
    viewer,
    stage: {
      id: "st-plague-cellar",
      stageSeq: 6,
      name: "封尸窖",
      environment:
        "封尸窖是石壁后的一口矮石窖，窖底比外面冷，砖缝里渗着黑水；空气里是石灰盖不住的腐味与黑蜡味。骨渣、黑蜡和烂裹尸布堆到脚踝，头顶的裂口透下一点灰白的光，照见空气里浮着的灰。",
      anchors: [
        {
          key: "small-coffin",
          name: "小棺",
          look: "窖底最上面的一口小棺，没有钉死；棺盖上放着一只被蜡封住哨口的木哨。",
          description: "棺盖上的钉子是弯的，钉尖没进木头。",
          items: [
            {
              itemSeq: 5,
              name: "木哨",
              kind: "valuable",
              kindLabel: "贵重品",
              reads: [],
              look: "一只拇指大的木哨，哨口被黑蜡封住，哨身上刻着一个歪歪扭扭的“卡”字。",
            },
          ],
          passages: [],
        },
        {
          key: "cellar-names",
          name: "石壁名字",
          look: "石壁上刻满名字，最下面一行被磨得发亮。",
          description: "最下面那一行被磨平的名字下面，还藏着一行更深的刻痕。",
          items: [],
          passages: [],
        },
        {
          key: "cellar-crack",
          name: "裂口",
          look: "头顶石壁上的一道裂口，透下灰白的光，边缘还挂着湿泥。",
          description: "裂口边上的湿泥是从砖缝里渗出来的，不是雨水泡的。",
          items: [],
          passages: [],
        },
      ],
      actors: [
        self(viewer.appearance),
        corpseMan(false, "倒在石壁前，围裙上的黑蜡被血冲开了一半，锤柄还压在手里。"),
      ],
      exits: [
        {
          stageId: "st-graveyard",
          name: "鸦葬岗",
          stageSeq: 4,
          displayLabel: "鸦葬岗",
          headcount: 0,
        },
      ],
      sealedExits: [],
    },
    names: [],
    knownWorld: worldOf([
      { stageId: "st-graveyard", headcount: 0 },
      { stageId: "st-plague-cellar", headcount: 0 },
    ]),
  },
} satisfies Record<string, GameView>;

export type CrowGraveState = keyof typeof crowGraveFixtures;

/** 「记录」浮窗的 fixture：上帝视角，写得出卡面上没有的薇拉。 */
export const crowGraveHistory: Record<CrowGraveState, GameMessage[]> = {
  graveyard: [
    message(1, "environment_change", "鸦葬岗的坡上起了风，石灰在枯草上打着旋。"),
    message(2, "move", "拾骨人伊莱翻过塌了半边的石墙。", { sourceActorId: "a1" }),
    message(3, "environment_change", "收尸人卡尔用锤柄在石壁上敲了三下，声音顺着坡滚下去。"),
    message(4, "say", "收尸人卡尔对着坡下喊：「滚出我的坟地。」", { sourceActorId: "a2" }),
    message(5, "hide", "鸦猎薇拉伏在坡上的坟包之间，一动不动。", { sourceActorId: "a3" }),
  ],
  watchtower: [
    message(1, "environment_change", "鸦葬岗的坡上起了风，石灰在枯草上打着旋。"),
    message(2, "move", "拾骨人伊莱翻过塌了半边的石墙。", { sourceActorId: "a1" }),
    message(3, "environment_change", "收尸人卡尔用锤柄在石壁上敲了三下，声音顺着坡滚下去。"),
    message(4, "say", "收尸人卡尔对着坡下喊：「滚出我的坟地。」", { sourceActorId: "a2" }),
    message(5, "hide", "鸦猎薇拉伏在坡上的坟包之间，一动不动。", { sourceActorId: "a3" }),
    message(6, "fit", "拾骨人伊莱把塔门钥匙插进塔门，锁孔里的黑蜡裂开。", { sourceActorId: "a1" }),
    message(7, "move", "拾骨人伊莱走进守夜塔。", { sourceActorId: "a1" }),
    message(8, "world_notification", "塔顶的火盆被点起来，烽火亮了。"),
  ],
  cellar: [
    message(1, "fit", "拾骨人伊莱把窖钉插进锁石，石壁裂开一道缝。", { sourceActorId: "a1" }),
    message(2, "move", "拾骨人伊莱挤进封尸窖。", { sourceActorId: "a1" }),
    message(3, "brawl", "收尸人卡尔跟着挤进来，封尸锤砸在石壁上。", { sourceActorId: "a2" }),
    message(4, "death", "收尸人卡尔倒在石壁前，不再动了。", { sourceActorId: "a2" }),
    message(5, "environment_change", "灰白的光从裂口漏下来，落在小棺上。"),
  ],
};

/** 事件流的一行：只写有变化的部分，其余字段按公开、无人称补齐。 */
function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `crow-m${sequence}`,
    sequence,
    clock: sequence,
    kind,
    stageId: "st-graveyard",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content,
    createdAt: `2026-03-02T21:${String(sequence).padStart(2, "0")}:00.000Z`,
    ...extra,
  };
}

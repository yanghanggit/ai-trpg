import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { equipmentSlots, selfSheet, sheetFixture } from "../../test/sheetFixtures";
import { knownWorldOf } from "../../test/worldFixture";

/**
 * 枯钟修道院（`dark-fantasy:bell-monastery`）的观看者投影；内容层在
 * `apps/server/seeds/dark-fantasy/bell-monastery.ts`。
 *
 * 无名者谁也不认识：墓园里三个人在卡面上只有未命名展示。
 */

const game = {
  id: "5f2b8c10-0000-4000-8000-00000000a001",
  name: "枯钟修道院的故事",
  slug: "mock-bell-monastery",
  status: "active" as const,
  version: 2,
  contentVersion: "bell-monastery.v27",
};

const viewer = {
  actorId: "n1",
  signatureId: "s4",
  name: "无名者",
  appearance:
    "身上裹着半幅发黄的裹尸布，布角拖过石灰；皮肤灰白，指甲缝里塞着干涸的黑蜡与棺木屑，锁骨上留着被锁链磨出的暗红旧痕；颈上挂着半截被鼠牙啃过的断链，断口发亮；走路时关节会发出干涩的响声。",
  form: "人类:高瘦，指节发白，袖口沾着棺木的灰。",
  concealed: false,
  statusEffects: [],
  hp: 20,
  stats: [
    { key: "maxHp", label: "最大生命", value: 20 },
    { key: "strength", label: "力量", value: 12 },
    { key: "wisdom", label: "智慧", value: 2 },
    { key: "agility", label: "敏捷", value: 3 },
  ],
  // 空手（伤害 = 力量 12），格挡来自裹尸布那 2 点。
  finals: [
    { key: "damage", label: "伤害", value: 12 },
    { key: "block", label: "格挡", value: 2 },
  ],
  items: [
    {
      itemSeq: 1,
      name: "发黄的裹尸布",
      kind: "armor",
      kindLabel: "护甲",
      reads: [{ label: "格挡", value: 2 }],
      look: "半幅发黄的粗麻裹尸布，布角沾着湿泥与石灰，还留着尸坑的霉味。",
      wearableSlot: { key: "armor" as const, label: "护甲" },
      wornSlot: { key: "armor" as const, label: "护甲" },
    },
    {
      itemSeq: 2,
      name: "颈上的断链",
      kind: "accessory",
      kindLabel: "饰品",
      reads: [],
      look: "半截被鼠牙啃过的铁链，断口发亮，仍挂在颈间。",
      wearableSlot: { key: "accessory" as const, label: "饰品" },
      wornSlot: { key: "accessory" as const, label: "饰品" },
    },
    {
      itemSeq: 3,
      name: "撬弯的棺钉",
      kind: "weapon",
      kindLabel: "武器",
      reads: [],
      look: "从棺盖上撬下来的一截铁钉，钉尖被撬弯，握在手里像一把短锥。",
      wearableSlot: { key: "weapon" as const, label: "武器" },
    },
  ],
  equipmentSlots,
};

/** 枯钟修道院这几座舞台的定数：名字与序号。 */
const STAGES = {
  "st-graveyard": { name: "墓园", stageSeq: 1, displayLabel: "墓园" },
  "st-coffin": { name: "棺材", stageSeq: 2, displayLabel: "棺材" },
  "st-cellar": { name: "地窖", stageSeq: 3, displayLabel: "地窖" },
  "st-crematorium": { name: "焚尸房", stageSeq: 5, displayLabel: "焚尸房" },
  "st-gate": { name: "铁闸门", stageSeq: 6, displayLabel: "铁闸门" },
} as const;

/** 通道表照种子的方向写：棺盖只往上通，那是「回不去」的那一条。 */
const PASSAGES = [
  ["st-coffin", "st-graveyard", "open"],
  ["st-graveyard", "st-cellar", "open"],
  ["st-cellar", "st-graveyard", "open"],
  ["st-graveyard", "st-crematorium", "open"],
  ["st-crematorium", "st-graveyard", "open"],
  ["st-graveyard", "st-gate", "open"],
  ["st-gate", "st-graveyard", "open"],
] as const;

/** 一屏的已知世界：站在去过的舞台上看得见门的那些边。 */
const worldOf = (visited: { stageId: string; headcount: number }[]) =>
  knownWorldOf({ stages: STAGES, visited, passages: PASSAGES });

export const bellMonasteryFixtures = {
  /** 开局：他还在棺材里，只有自己，只有一条往上爬的路。 */
  coffin: {
    game,
    messageCursor: 6,
    viewer,
    stage: {
      id: "st-coffin",
      stageSeq: 2,
      name: "棺材",
      environment:
        "棺材停在乱葬坑的坑沿，棺木半陷在薄土里，坑壁陡而松，只有一条塌了半边的土坡通向墓园，只能往上爬，回不去。棺内很窄，肩背抵着两侧棺板，空气里全是土腥与蜡味；内壁的符文在暗处泛出干涸的黑亮，钟形花纹中央被指甲抠出一道浅坑，坑里还剩着黑蜡的碎屑。棺底积着薄薄一层石灰、碎木屑和几粒发黑的种子，棺角被鼠牙啃出一个破洞。",
      anchors: [],
      gates: [
        {
          key: "coffin-mouth",
          name: "棺盖",
          scenery: {
            itemSeq: 91,
            name: "棺盖",
            kind: "scenery",
            kindLabel: "布景",
            reads: [],
            look: "头顶没有被钉死的棺盖，只压着一层薄土，边上还挂着一根弯钉；缝里漏下石灰和天光。",
            description: "没有钉死的棺盖。",
          },
          passages: [
            {
              stageId: "st-graveyard",
              stageSeq: 1,
              name: null,
              displayLabel: "未探明地点",
              passage: "open" as const,
            },
          ],
        },
      ],
      actors: [
        {
          actorId: "n1",
          signatureId: "s4",
          signatureSeq: 7,
          unnamed: false,
          name: "无名者",
          appearance: "身上裹着半幅发黄的裹尸布，布角拖过石灰；颈上挂着半截被鼠牙啃过的断链。",
          form: "人类:高瘦，指节发白，袖口沾着棺木的灰。",
          self: true,
          alive: true,
          sheet: selfSheet(viewer),
        },
      ],
      // 只往上通墓园：坑壁陡，回不去。没爬上去过，所以只有展示占位。
      exits: [
        {
          stageId: "st-graveyard",
          name: null,
          stageSeq: 1,
          displayLabel: "未探明地点",
          headcount: null,
        },
      ],
      sealedExits: [],
    },
    names: [],
    // 棺材里只剩自己一个人。
    knownWorld: worldOf([{ stageId: "st-coffin", headcount: 1 }]),
  },

  /** 爬到墓园：三个人都不认识，只有未命名展示。 */
  graveyard: {
    game: { ...game, version: 6 },
    messageCursor: 6,
    viewer,
    stage: {
      id: "st-graveyard",
      stageSeq: 1,
      name: "墓园",
      environment:
        "墓园在修道院中庭，一圈倒塌的石墙围着枯草地；石灰在枯草上结出白斑，墓碑之间插着几十块木牌，只剩模糊的日期。北侧是铁闸门，西侧石阶向下通往地窖，东边小屋后是焚尸房，南面斜坡通向乱葬坑。雨气还没散，石阶与坡面都湿滑，风穿过石墙的缺口。",
      anchors: [],
      gates: [
        {
          key: "pit-edge",
          name: "坑沿",
          passages: [],
        },
        {
          key: "lock",
          name: "北侧闸门",
          situation: "铁闸门上缠着三圈铁链，锁孔里塞着蜡。",
          scenery: {
            itemSeq: 92,
            name: "锁孔",
            kind: "scenery",
            kindLabel: "布景",
            reads: [],
            look: "墓园北侧的铁闸门，门板上的锁孔边缘磨得发亮。",
          },
          passages: [
            {
              stageId: "st-gate",
              stageSeq: 6,
              name: null,
              displayLabel: "未探明地点",
              passage: "open" as const,
            },
          ],
        },
        {
          key: "cellar-stairs",
          name: "西侧石阶",
          scenery: {
            itemSeq: 93,
            name: "地窖石阶",
            kind: "scenery",
            kindLabel: "布景",
            reads: [],
            look: "墓园西侧向下的石阶，阶面结着湿泥，尽头没入黑暗。",
          },
          passages: [
            {
              stageId: "st-cellar",
              stageSeq: 3,
              name: null,
              displayLabel: "未探明地点",
              passage: "open" as const,
            },
          ],
        },
        {
          key: "crematorium-door",
          name: "东侧木门",
          scenery: {
            itemSeq: 94,
            name: "焚尸房的门",
            kind: "scenery",
            kindLabel: "布景",
            reads: [],
            look: "东边小屋后一扇通焚尸房的木门，门板被烟熏黑，门缝里飘出焦糊味。",
          },
          passages: [
            {
              stageId: "st-crematorium",
              stageSeq: 5,
              name: null,
              displayLabel: "未探明地点",
              passage: "open" as const,
            },
          ],
        },
      ],
      actors: [
        {
          actorId: "n1",
          signatureId: "s4",
          signatureSeq: 7,
          unnamed: false,
          name: "无名者",
          appearance: "身上裹着半幅发黄的裹尸布，布角拖过石灰；颈上挂着半截被鼠牙啃过的断链。",
          form: "人类:高瘦，指节发白，袖口沾着棺木的灰。",
          self: true,
          alive: true,
          sheet: selfSheet(viewer),
        },
        {
          actorId: "o1",
          signatureId: "s1",
          signatureSeq: 8,
          unnamed: true,
          name: "未命名者",
          appearance: "旧呢斗篷上沾着石灰与新土，背后斜靠一把磨亮的铁锹。",
          form: "人类:驼背的老人，兜帽压得很低，手背全是裂口。",
          self: false,
          alive: true,
          sheet: sheetFixture(),
        },
        {
          actorId: "c1",
          signatureId: "s2",
          signatureSeq: 9,
          unnamed: true,
          name: "未命名者",
          appearance: "一条黑狗，肋骨顶着一层湿亮的皮，左耳缺了一角。",
          form: "野兽:黑狗，肋骨顶着一层湿亮的皮，左耳缺了一角。",
          self: false,
          alive: true,
          sheet: sheetFixture(),
        },
        {
          actorId: "b1",
          signatureId: "s3",
          signatureSeq: 10,
          unnamed: true,
          name: "未命名者",
          appearance: "灰扑扑的小鼠，左后腿有点瘸，尾巴尖被咬断过。",
          form: "野兽:灰鼠，左后腿有点瘸，尾巴尖被咬断过。",
          self: false,
          alive: true,
          sheet: sheetFixture(),
        },
      ],
      // 三个出口都还没走过：只有展示占位，名字与人数都还不知道。
      exits: [
        {
          stageId: "st-cellar",
          name: null,
          stageSeq: 3,
          displayLabel: "未探明地点",
          headcount: null,
        },
        {
          stageId: "st-crematorium",
          name: null,
          stageSeq: 5,
          displayLabel: "未探明地点",
          headcount: null,
        },
        {
          stageId: "st-gate",
          name: null,
          stageSeq: 6,
          displayLabel: "未探明地点",
          headcount: null,
        },
      ],
      sealedExits: [],
    },
    names: [],
    knownWorld: worldOf([
      { stageId: "st-coffin", headcount: 0 },
      { stageId: "st-graveyard", headcount: 0 },
    ]),
  },
} satisfies Record<string, GameView>;

export type BellMonasteryState = keyof typeof bellMonasteryFixtures;

/**
 * 「记录」浮窗：事件流是上帝视角、带真名的，所以这里能看见「奥德里克」——
 * 而卡面上还只有 `#8`。这个落差就是「认知」与「回顾」两条通道的分工。
 */
export const bellMonasteryHistory = {
  coffin: [
    message(1, "environment_change", "棺材里的石灰落了一层，棺盖缝里漏下一线灰白的天光。"),
    message(2, "move", "无名者把棺盖推开一道缝，土和石灰掉进领口。", { sourceActorId: "n1" }),
  ],
  graveyard: [
    message(1, "environment_change", "棺材里的石灰落了一层，棺盖缝里漏下一线灰白的天光。"),
    message(2, "move", "无名者把棺盖推开一道缝，土和石灰掉进领口。", { sourceActorId: "n1" }),
    message(3, "move", "无名者从棺材爬向墓园。", { sourceActorId: "n1" }),
    message(4, "say", "奥德里克对无名者说：「站着别动。你从哪儿爬出来的。」", {
      sourceActorId: "o1",
      targetActorId: "n1",
    }),
    message(5, "brawl", "小狗「煤渣」扑向无名者。", { sourceActorId: "c1", targetActorId: "n1" }),
    message(6, "environment_change", "石灰在枯草上结出白斑，铁闸门上的链条响了一声。"),
  ],
} satisfies Record<keyof typeof bellMonasteryFixtures, GameMessage[]>;

/** 事件流的一行：只写有变化的部分，其余按「发生在墓园、公开、无人称」补齐。 */
function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `bell-m${sequence}`,
    sequence,
    clock: sequence,
    kind,
    stageId: "st-graveyard",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content,
    createdAt: `2026-02-02T20:${String(sequence).padStart(2, "0")}:00.000Z`,
    ...extra,
  };
}

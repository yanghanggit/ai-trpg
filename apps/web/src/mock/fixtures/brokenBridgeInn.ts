import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { equipmentSlots } from "./slots";

/**
 * 断桥客栈（`dark-fantasy:broken-bridge-inn`）的观看者投影。
 *
 * 内容层在 `apps/server/seeds/dark-fantasy/broken-bridge-inn.ts`；这里只抄「这一局在玩家
 * 眼里是什么样」：一间没有出口的炉厅、三个能开口的人、四件随身物。抄形状不抄 id 与序号——
 * 序号由引擎按建局顺序分配，fixture 里只要看起来合理。
 *
 * 这个剧本专门用来开发非战斗动作与外观通知：`say` / `whisper` / `announce` 走公共事件流；
 * `equip` / `unequip` 同样各落一行（谁把什么穿到哪个槽是世界事实），触发外观重算时再加一条
 * `appearance`。旁人**知不知道**不靠这两行——他们只拿到外观观察。
 */

const game = {
  id: "9a3c1d20-0000-4000-8000-00000000b001",
  name: "断桥客栈的故事",
  slug: "mock-inn",
  status: "active" as const,
  version: 3,
  contentVersion: "broken-bridge-inn.v2",
};

type Item = GameView["viewer"]["items"][number];

/**
 * 行李里的四件：两件穿着，两件在包里。
 *
 * 穿着的不离开背包——穿上只是多一个「穿在哪」的读数，这正是背包能出「卸下」按钮的依据。
 */
const items: Item[] = [
  {
    name: "湿透的旧斗篷",
    kind: "armor",
    kindLabel: "护甲",
    reads: [{ label: "格挡", value: 1 }],
    description: "粗呢斗篷在雨里泡透了，下摆滴着泥水，肩缝磨得发白；兜帽的边缘已经卷起。",
    wearableSlot: { key: "armor", label: "护甲" },
    wornSlot: { key: "armor", label: "护甲" },
  },
  {
    name: "干羊毛斗篷",
    kind: "armor",
    kindLabel: "护甲",
    reads: [{ label: "格挡", value: 2 }],
    description: "从行李底层翻出来的一件干羊毛斗篷，领口缝着补丁，还带着旧行李的霉味。",
    wearableSlot: { key: "armor", label: "护甲" },
  },
  {
    name: "灰羊毛围巾",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    description: "一条洗得发白的灰羊毛围巾，末端磨出了毛边，绕在领口时露出一截。",
    wearableSlot: { key: "accessory", label: "饰品" },
    wornSlot: { key: "accessory", label: "饰品" },
  },
  {
    name: "贴身的骨符",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    description: "一截巴掌长的旧骨片，用皮绳系在腰上、贴着皮肉；上面刻着几道看不出意思的浅痕。",
    wearableSlot: { key: "accessory", label: "饰品" },
  },
];

/**
 * 「行囊塞满」那一档：开局四件之外再塞一包杂物，专门用来演手牌横向滚动。
 *
 * 两件穿在身上、其余都在包里，所以手牌是「主角 + 十四件」，一屏放不下。
 * 这里只加数据，不改流程：拖拽、点开详情、切行都还是同一套。
 */
const packedItems: Item[] = [
  ...items,
  {
    name: "粗麻绳",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    description: "一捆被雨泡硬的粗麻绳，绳头散着，像是从哪张网上割下来的。",
  },
  {
    name: "火折子",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    description: "竹管里塞着引火的棉絮，晃一晃还能听见细碎的响。",
  },
  {
    name: "干粮",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    description: "用油纸包着的硬饼，边角已经发霉，掰开时掉渣。",
  },
  {
    name: "旧地图",
    kind: "valuable",
    kindLabel: "贵重品",
    reads: [],
    description: "一张对折过很多次的皮纸，桥与河道的位置被手指磨得发白。",
  },
  {
    name: "铜扣",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    description: "从旧衣上拆下来的铜扣，背面刻着一个看不清的姓。",
  },
  {
    name: "半瓶灯油",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    description: "瓶口塞着布团，油只剩一半，晃起来有股呛人的烟味。",
  },
  {
    name: "折刀",
    kind: "weapon",
    kindLabel: "武器",
    reads: [{ label: "伤害", value: 2 }],
    description: "一柄短折刀，刀刃上有几处卷口，刀柄缠着发黑的麻线。",
    wearableSlot: { key: "weapon", label: "武器" },
  },
  {
    name: "霉味药包",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    description: "纸包上写着几味药名，纸角被潮气浸成了深色。",
  },
  {
    name: "磨亮的铜板",
    kind: "valuable",
    kindLabel: "贵重品",
    reads: [],
    description: "一枚被摸得发亮的旧铜板，边缘薄得能割手。",
  },
  {
    name: "木梳",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    description: "缺了两根齿的木梳，梳背刻着半朵花。",
    wearableSlot: { key: "accessory", label: "饰品" },
  },
  {
    name: "写坏的符纸",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    description: "黄纸上的朱砂写到一半断了笔，符文歪向一边。",
  },
  {
    name: "缺口的陶片",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    description: "一片带着釉光的陶片，断口很新，像是刚摔的。",
  },
];

/** 换装之后：干斗篷上身，另外两件都退回背包（四件一件不少）。 */
const dressedItems: Item[] = items.map((item) => {
  const { wornSlot: _dropped, ...rest } = item;
  return item.name === "干羊毛斗篷" ? { ...rest, wornSlot: { key: "armor", label: "护甲" } } : rest;
});

/** 玩家是那个无名旅人：湿斗篷与围巾都在身上，行李里还有一件干的与一枚骨符。 */
const viewer = {
  actorId: "t1",
  signatureId: "s3",
  name: "无名旅人",
  appearance:
    "湿透的旧斗篷一直盖到膝盖，兜帽压得很低，只露出下巴和一段发白的嘴唇；领口绕着一条湿透的灰羊毛围巾，末端贴在胸口；靴子上全是泥，走路时几乎没有声音。",
  concealed: false,
  appearanceStale: false,
  hp: 20,
  stats: [
    { key: "maxHp", label: "最大生命", value: 20 },
    { key: "strength", label: "力量", value: 10 },
    { key: "wisdom", label: "智慧", value: 6 },
    { key: "agility", label: "敏捷", value: 6 },
  ],
  // 没有武器（伤害 = 力量），格挡来自湿斗篷那 1 点。
  finals: [
    { key: "damage", label: "伤害", value: 10 },
    { key: "block", label: "格挡", value: 1 },
  ],
  items,
  equipmentSlots,
};

/**
 * 一间炉厅、三个人。
 *
 * 称呼按观察者渲染：旅人只认「掌柜的」「盐贩子」，温娜与戈特彼此用的是对方的名字。
 * 所以卡面标题是称呼，不是真名——真名只能靠对话说出来。
 */
const stage = {
  id: "st1",
  name: "炉厅",
  environment:
    "炉厅不大，梁上挂着熏黑的铁钩；炉膛里的火压得很低，湿柴偶尔爆出一声轻响。三张桌子拼在一起，桌面被酒渍和刀痕磨得发亮；靠墙的长凳有一条腿垫着碎砖。柜台后堆着几只封口的陶罐，墙上钉着一张发霉的皮纸。门板被雨点砸得直响，门缝里渗进冷风和泥水；窗子用木闩顶着，玻璃上蒙着一层水汽。楼梯通向楼上，梯口挂着一块褪色的布帘。",
  // 三个锚点都不承载道具：这一局不验证拾取与偷窃。
  anchors: [
    {
      key: "hearth",
      label: "炉膛",
      description: "石砌的炉膛，火压得很低，旁边堆着几根半湿的柴。",
      items: [],
    },
    {
      key: "counter",
      label: "柜台",
      description: "靠墙的旧木柜台，台面被手肘磨得发亮；柜台下塞着几只封口的陶罐。",
      items: [],
    },
    {
      key: "door",
      label: "店门",
      description: "通往后院的木门，门板被雨点砸得直响，门缝里渗进泥水。",
      items: [],
    },
  ],
  actors: [
    {
      actorId: "t1",
      signatureId: "s3",
      token: "无名旅人",
      name: "无名旅人",
      appearance:
        "湿透的旧斗篷一直盖到膝盖，兜帽压得很低，只露出下巴和一段发白的嘴唇；领口绕着一条湿透的灰羊毛围巾。",
      self: true,
      alive: true,
    },
    {
      actorId: "w1",
      signatureId: "s1",
      token: "掌柜的",
      name: "掌柜的",
      appearance:
        "灰白的头发用一根木簪别在脑后，肩膀宽，左手少一截小指；粗布围裙上全是灶灰、油渍和洗不掉的旧血印。她站在柜台后面时，像一件用旧了但还没坏的家具。",
      self: false,
      alive: true,
    },
    {
      actorId: "g1",
      signatureId: "s2",
      token: "盐贩子",
      name: "盐贩子",
      appearance:
        "补过三次的毡帽压得很低，瘦小的身子裹在一件过长的旧外套里；腰间挂着一杆小秤和一只磨破的褡裢，手指被盐渍咬得发白。",
      self: false,
      alive: true,
    },
  ],
  // 单房间是设计：没有相邻舞台，也没有可走的边。
  exits: [],
  sealedExits: [],
};

/** 认得的人：只有这两条，且都来自开局关系（`source: "content"`）。 */
const names = [
  {
    name: "掌柜的",
    token: "#2",
    form: "人类:中年女人，肩膀宽，左手少一截小指；围裙上全是灶灰与油渍。",
    source: "content" as const,
    learnedAt: null,
  },
  {
    name: "盐贩子",
    token: "#3",
    form: "人类:瘦小，戴一顶补过的毡帽，鼻子尖，笑起来露出缺牙。",
    source: "content" as const,
    learnedAt: null,
  },
];

export const innFixtures = {
  /** 开局：湿斗篷与围巾都在身上，三个人都在炉厅。 */
  active: {
    game,
    // 公共事件流走到第几条：与这一份的「记录」对得上（36 条）。
    messageCursor: 36,
    viewer,
    stage,
    names,
    visitedStages: [{ stageId: "st1", name: "炉厅" }],
  },

  /**
   * 行囊塞满：同一间炉厅、同一条时间线，只是包里多了一堆杂物。
   *
   * 这一档不铺记录，专门用来看手牌滚动；记录为空，未读数也跟着为 0。
   */
  packed: {
    game: { ...game, version: 4 },
    messageCursor: 0,
    viewer: { ...viewer, items: packedItems },
    stage,
    names,
    visitedStages: [{ stageId: "st1", name: "炉厅" }],
  },

  /**
   * 换装之后：干羊毛斗篷上身，湿斗篷与围巾退回背包。
   *
   * 与开局的差别有三处：外观文本、版本号、哪件带着「穿在哪」。包里的东西一件不少。
   */
  changed: {
    game: { ...game, version: 7 },
    messageCursor: 8,
    viewer: {
      ...viewer,
      items: dressedItems,
      // 干羊毛斗篷 2 点格挡。
      finals: [
        { key: "damage", label: "伤害", value: 10 },
        { key: "block", label: "格挡", value: 2 },
      ],
      appearance:
        "干燥的羊毛斗篷披在肩上，领口的补丁朝外，下摆还带着旧行李的褶子；脖子上留着一道被湿围巾勒出的红痕；靴子上的泥干成了壳，走路时几乎没有声音。",
    },
    stage,
    names,
    visitedStages: [{ stageId: "st1", name: "炉厅" }],
  },
} satisfies Record<string, GameView>;

/**
 * 「记录」浮窗的 fixture：内容按引擎写公共事件流的写法抄——
 * `say` 是「甲对乙说：…」，`whisper` 是「甲对乙耳语：…」且只有目标收得到，
 * `announce` 是「甲公开说：…」；都带真名，因为事件流是上帝视角。
 *
 * 换装也在里面：`equip` / `unequip` 一行、外观重算一行（`appearance` 只在真的变了才写）。
 * 事件流是上帝视角；旁人记不记得住另说——旁人只有外观观察，所以 `changed` 的差别
 * 同时体现在外观与别人的问话里。
 */
export const innHistory = {
  active: [
    // kind 与真实事件流同一个词表：舞台变化是 `environment_change`，动作是动作名。
    message(1, "environment_change", "雨把门板砸得直响，炉膛里的火压得很低。"),
    message(2, "say", "温娜对无名旅人说：「门关上。风把火吹歪了。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
    }),
    message(3, "announce", "温娜公开说：今夜谁都别上楼。", { sourceActorId: "w1" }),
    message(4, "whisper", "温娜对无名旅人耳语：柜台下的罐子不给人碰。", {
      sourceActorId: "w1",
      targetActorId: "t1",
      visibility: "private",
    }),
    message(5, "say", "戈特对无名旅人说：「老兄，南边来的？桥那头有人接吗。」", {
      sourceActorId: "g1",
      targetActorId: "t1",
    }),
    message(6, "environment_change", "湿柴在炉膛里爆了一声，火星溅到石沿上。"),
    message(7, "wait", "无名旅人留在原地，继续观察四周。", { sourceActorId: "t1" }),
    message(8, "environment_change", "门缝里渗进来的泥水在地上摊开一小片，慢慢向柜台那边爬。"),
    message(9, "say", "无名旅人对温娜说：「桥那边塌了半边，我是蹚水过来的。」", {
      sourceActorId: "t1",
      targetActorId: "w1",
    }),
    message(10, "say", "温娜对无名旅人说：「塌了就别想着今晚回去。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
    }),
    message(11, "wait", "戈特留在原地，继续观察四周。", { sourceActorId: "g1" }),
    message(12, "environment_change", "楼上传来一声闷响，像是有东西从木板床上滚了下来。"),
    message(13, "say", "戈特对温娜说：「楼上那位又醒了？」", {
      sourceActorId: "g1",
      targetActorId: "w1",
    }),
    message(14, "whisper", "温娜对戈特耳语：别去碰楼梯口那块布帘。", {
      sourceActorId: "w1",
      targetActorId: "g1",
      visibility: "private",
    }),
    message(15, "wait", "无名旅人留在原地，继续观察四周。", { sourceActorId: "t1" }),
    message(16, "environment_change", "炉膛里的火苗矮下去一截，铁钩上的水汽凝成水滴。"),
    message(17, "move", "戈特从桌边挪到门边。", { sourceActorId: "g1" }),
    message(18, "say", "戈特对无名旅人说：「门是我开的，你别站太近。」", {
      sourceActorId: "g1",
      targetActorId: "t1",
    }),
    message(19, "pickup", "无名旅人从柜台上拾取了半截蜡烛。", { sourceActorId: "t1" }),
    message(20, "say", "温娜对无名旅人说：「拿了就点着，别把蜡油滴在桌上。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
    }),
    message(21, "environment_change", "蜡烛点起来，火光把三个人的影子推到墙上。"),
    message(22, "announce", "戈特公开说：雨小一点我就走，谁都别拦。", { sourceActorId: "g1" }),
    message(23, "wait", "温娜留在原地，继续观察四周。", { sourceActorId: "w1" }),
    message(24, "environment_change", "窗外一道闪，屋里所有铜器一起亮了一下。"),
    message(25, "say", "无名旅人对戈特说：「桥头的绳子还挂着，明早能过去。」", {
      sourceActorId: "t1",
      targetActorId: "g1",
    }),
    message(26, "equip", "无名旅人穿上了贴身的骨符（饰品）。", { sourceActorId: "t1" }),
    message(27, "appearance", "无名旅人的可见外观变了：湿斗篷外多了一枚贴在腰上的旧骨片。", {
      sourceActorId: "t1",
    }),
    message(28, "whisper", "戈特对无名旅人耳语：那枚骨头别让旁人看见。", {
      sourceActorId: "g1",
      targetActorId: "t1",
      visibility: "private",
    }),
    message(29, "world_notification", "夜往深里走了一层。"),
    message(30, "environment_change", "炉膛里的炭塌了一角，火星顺着炉沿烧到了柴堆边缘。"),
    message(31, "say", "温娜对戈特说：「踩灭它。」", {
      sourceActorId: "w1",
      targetActorId: "g1",
    }),
    message(32, "brawl", "戈特扑向炉膛边的柴堆。", { sourceActorId: "g1", targetActorId: null }),
    message(33, "environment_change", "火被踩灭在石沿上，屋里只剩蜡烛那点光。"),
    message(34, "unequip", "无名旅人卸下了灰羊毛围巾（饰品）。", { sourceActorId: "t1" }),
    message(35, "appearance", "无名旅人的可见外观变了：领口空了出来，湿痕还留在颈上。", {
      sourceActorId: "t1",
    }),
    message(36, "say", "戈特对无名旅人说：「你这身干得快啊，老兄。」", {
      sourceActorId: "g1",
      targetActorId: "t1",
    }),
  ],
  changed: [
    message(1, "environment_change", "雨把门板砸得直响，炉膛里的火压得很低。"),
    message(2, "say", "温娜对无名旅人说：「门关上。风把火吹歪了。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
    }),
    message(3, "announce", "温娜公开说：今夜谁都别上楼。", { sourceActorId: "w1" }),
    // 换装的两行：穿脱一条（谁把什么穿到哪个槽），外观重算一条（带新外观全文）。
    message(4, "equip", "无名旅人穿上了干羊毛斗篷（护甲）。", { sourceActorId: "t1" }),
    message(5, "appearance", "无名旅人的可见外观变了：干燥的羊毛斗篷披在肩上，领口的补丁朝外。", {
      sourceActorId: "t1",
    }),
    message(6, "environment_change", "湿柴在炉膛里爆了一声，火星溅到石沿上。"),
    message(7, "say", "戈特对无名旅人说：「你这身干得快啊，老兄。」", {
      sourceActorId: "g1",
      targetActorId: "t1",
    }),
    message(8, "whisper", "戈特对无名旅人耳语：斗篷底下藏着什么，我不问。", {
      sourceActorId: "g1",
      targetActorId: "t1",
      visibility: "private",
    }),
  ],
  // 这一档只演手牌滚动，不铺记录。
  packed: [],
} satisfies Record<keyof typeof innFixtures, GameMessage[]>;

/** 事件流的一行：只写有变化的部分，其余按「发生在炉厅、公开、无人称」补齐。 */
function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `inn-m${sequence}`,
    sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    visibility: "stage",
    content,
    createdAt: `2026-02-01T21:${String(sequence).padStart(2, "0")}:00.000Z`,
    ...extra,
  };
}

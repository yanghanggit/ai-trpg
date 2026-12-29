import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import { equipmentSlots, selfSheet, sheetFixture } from "../../test/sheetFixtures";
import { knownWorldOf } from "../../test/worldFixture";

/**
 * 断桥客栈（`dark-fantasy:broken-bridge-inn`）的观看者投影。
 *
 * 内容层在 `apps/server/seeds/dark-fantasy/broken-bridge-inn.ts`；这里只抄「这一局在玩家
 * 眼里是什么样」：一间没有出口的炉厅、三个能开口的人、四件随身物。id 不抄，道具序号取一组
 * 合理定值。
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
  contentVersion: "broken-bridge-inn.v16",
};

type Item = GameView["viewer"]["items"][number];

/**
 * 行李里的四件：两件穿着，两件在包里。
 *
 * 穿着的不离开背包——穿上只是多一个「穿在哪」的读数，这正是背包能出「卸下」按钮的依据。
 */
const items: Item[] = [
  {
    itemSeq: 1,
    name: "旧斗篷",
    kind: "armor",
    kindLabel: "护甲",
    reads: [{ label: "格挡", value: 1 }],
    look: "粗呢斗篷，下摆盖到膝盖，肩缝磨得发白；兜帽的边缘已经卷起。",
    wearableSlot: { key: "armor", label: "护甲" },
    wornSlot: { key: "armor", label: "护甲" },
  },
  {
    itemSeq: 2,
    name: "羊毛斗篷",
    kind: "armor",
    kindLabel: "护甲",
    reads: [{ label: "格挡", value: 2 }],
    look: "从行李底层翻出来的一件羊毛斗篷，领口缝着补丁，还带着旧行李的霉味。",
    wearableSlot: { key: "armor", label: "护甲" },
  },
  {
    itemSeq: 3,
    name: "灰羊毛围巾",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    look: "一条洗得发白的灰羊毛围巾，末端磨出了毛边，绕在领口时露出一截。",
    wearableSlot: { key: "accessory", label: "饰品" },
    wornSlot: { key: "accessory", label: "饰品" },
  },
  {
    itemSeq: 4,
    name: "贴身的骨符",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    look: "一截巴掌长的旧骨片，用皮绳系在腰上、贴着皮肉；上面刻着几道看不出意思的浅痕。",
    wearableSlot: { key: "accessory", label: "饰品" },
  },
  {
    itemSeq: 5,
    name: "短刀",
    kind: "weapon",
    kindLabel: "武器",
    reads: [{ label: "伤害", value: 2 }],
    look: "一柄裹在油布里的短刀，刀身窄，刃口有几处细小的豁口；刀柄缠着防滑的布条，抽出来时只有一声轻响。",
    wearableSlot: { key: "weapon", label: "武器" },
  },
];

/**
 * 「行囊塞满」那一档：开局五件之外再塞一包杂物，专门用来演手牌横向滚动。
 *
 * 两件穿在身上、其余都在包里，所以手牌是「主角 + 十五件」，一屏放不下。
 * 包里那把「折刀」与短刀同槽：武器也能同一槽换来换去。
 * 这里只加数据，不改流程：拖拽、点开详情、切行都还是同一套。
 */
const packedItems: Item[] = [
  ...items,
  {
    itemSeq: 6,
    name: "粗麻绳",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    look: "一捆被雨泡硬的粗麻绳，绳头散着，像是从哪张网上割下来的。",
  },
  {
    itemSeq: 7,
    name: "火折子",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    look: "竹管里塞着引火的棉絮，晃一晃还能听见细碎的响。",
  },
  {
    itemSeq: 8,
    name: "干粮",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    look: "用油纸包着的硬饼，边角已经发霉，掰开时掉渣。",
  },
  {
    itemSeq: 9,
    name: "旧地图",
    kind: "special",
    kindLabel: "特殊道具",
    reads: [],
    look: "一张对折过很多次的皮纸，桥与河道的位置被手指磨得发白。",
  },
  {
    itemSeq: 10,
    name: "铜扣",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    look: "从旧衣上拆下来的铜扣，背面刻着一个看不清的姓。",
  },
  {
    itemSeq: 11,
    name: "半瓶灯油",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    look: "瓶口塞着布团，油只剩一半，晃起来有股呛人的烟味。",
  },
  {
    itemSeq: 12,
    name: "折刀",
    kind: "weapon",
    kindLabel: "武器",
    reads: [{ label: "伤害", value: 2 }],
    look: "一柄短折刀，刀刃上有几处卷口，刀柄缠着发黑的麻线。",
    wearableSlot: { key: "weapon", label: "武器" },
  },
  {
    itemSeq: 13,
    name: "霉味药包",
    kind: "consumable",
    kindLabel: "消耗品",
    reads: [],
    look: "纸包上写着几味药名，纸角被潮气浸成了深色。",
  },
  {
    itemSeq: 14,
    name: "磨亮的铜板",
    kind: "special",
    kindLabel: "特殊道具",
    reads: [],
    look: "一枚被摸得发亮的旧铜板，边缘薄得能割手。",
  },
  {
    itemSeq: 15,
    name: "木梳",
    kind: "accessory",
    kindLabel: "饰品",
    reads: [],
    look: "缺了两根齿的木梳，梳背刻着半朵花。",
    wearableSlot: { key: "accessory", label: "饰品" },
  },
  {
    itemSeq: 16,
    name: "写坏的符纸",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    look: "黄纸上的朱砂写到一半断了笔，符文歪向一边。",
  },
  {
    itemSeq: 17,
    name: "缺口的陶片",
    kind: "material",
    kindLabel: "材料",
    reads: [],
    look: "一片带着釉光的陶片，断口很新，像是刚摔的。",
  },
];

/** 换装之后：羊毛斗篷上身，另外几件都退回背包（五件一件不少）。 */
const dressedItems: Item[] = items.map((item) => {
  const { wornSlot: _dropped, ...rest } = item;
  return item.name === "羊毛斗篷" ? { ...rest, wornSlot: { key: "armor", label: "护甲" } } : rest;
});

/** 玩家是那个无名旅人：旧斗篷与围巾都在身上，行李里还有一件备用的、一枚骨符与一柄短刀。 */
const viewer = {
  actorId: "t1",
  signatureId: "s3",
  name: "无名旅人",
  appearance:
    "被雨泡透的旧斗篷一直盖到膝盖，兜帽压得很低，只露出下巴和一段发白的嘴唇；领口绕着一条湿透的灰羊毛围巾，末端贴在胸口；靴子上全是泥，走路时几乎没有声音。",
  concealed: false,
  statusEffects: [],
  hp: 20,
  stats: [
    { key: "maxHp", label: "最大生命", value: 20 },
    { key: "strength", label: "力量", value: 10 },
    { key: "wisdom", label: "智慧", value: 6 },
    { key: "agility", label: "敏捷", value: 6 },
  ],
  // 空手时伤害就是力量，格挡来自旧斗篷那 1 点；短刀穿着时再添 2 点伤害。
  finals: [
    { key: "damage", label: "伤害", value: 10 },
    { key: "block", label: "格挡", value: 1 },
  ],
  items,
  equipmentSlots,
};

const travelerOnStage = {
  actorId: "t1",
  signatureId: "s3",
  signatureSeq: 1,
  unnamed: false,
  name: "无名旅人",
  appearance:
    "旧斗篷一直盖到膝盖，兜帽压得很低，只露出下巴和一段发白的嘴唇；领口绕着一条湿透的灰羊毛围巾。",
  form: "人类:中等身量，兜帽压得很低，只看得见下巴和一段发白的嘴唇。",
  self: true,
  alive: true,
  sheet: selfSheet(viewer),
};

const wennaOnStage = {
  actorId: "w1",
  signatureId: "s1",
  signatureSeq: 2,
  unnamed: true,
  name: "未命名者",
  appearance:
    "灰白的头发用一根木簪别在脑后，肩膀宽，左手少一截小指；粗布围裙上全是灶灰、油渍和洗不掉的旧血印。她站在柜台后面时，像一件用旧了但还没坏的家具。",
  form: "人类:中年女人，肩膀宽，左手少一截小指；围裙上全是灶灰与油渍。",
  self: false,
  alive: true,
  sheet: sheetFixture({
    hp: 18,
    stats: [
      { key: "maxHp", label: "最大生命", value: 18 },
      { key: "strength", label: "力量", value: 9 },
      { key: "wisdom", label: "智慧", value: 7 },
      { key: "agility", label: "敏捷", value: 5 },
    ],
    finals: [
      { key: "damage", label: "伤害", value: 12 },
      { key: "block", label: "格挡", value: 2 },
    ],
    items: [
      {
        itemSeq: 18,
        name: "剔骨刀",
        kind: "weapon",
        kindLabel: "武器",
        reads: [{ label: "伤害", value: 3 }],
        look: "刀身窄得能塞进骨缝，刀背磨得发亮；柄上缠的布条被手汗浸成了深褐色。",
        wearableSlot: { key: "weapon", label: "武器" },
        wornSlot: { key: "weapon", label: "武器" },
      },
      {
        itemSeq: 19,
        name: "油布围裙",
        kind: "armor",
        kindLabel: "护甲",
        reads: [{ label: "格挡", value: 2 }],
        look: "厚油布缝的围裙，前襟结着一层洗不掉的旧血印，边角被灶火燎得发硬。",
        wearableSlot: { key: "armor", label: "护甲" },
        wornSlot: { key: "armor", label: "护甲" },
      },
    ],
  }),
};

const gottOnStage = {
  actorId: "g1",
  signatureId: "s2",
  signatureSeq: 3,
  unnamed: true,
  name: "未命名者",
  appearance:
    "补过三次的毡帽压得很低，瘦小的身子裹在一件过长的旧外套里；腰间挂着一杆小秤和一只磨破的褡裢，手指被盐渍咬得发白。旧外套肩头洇着深色，毡帽边沿塌了一圈，鞋面上全是泥点。",
  form: "人类:瘦小，戴一顶补过的毡帽，鼻子尖，笑起来露出缺牙。",
  self: false,
  alive: true,
  sheet: sheetFixture({
    hp: 14,
    stats: [
      { key: "maxHp", label: "最大生命", value: 14 },
      { key: "strength", label: "力量", value: 6 },
      { key: "wisdom", label: "智慧", value: 8 },
      { key: "agility", label: "敏捷", value: 8 },
    ],
    finals: [
      { key: "damage", label: "伤害", value: 6 },
      { key: "block", label: "格挡", value: 1 },
    ],
    // 从桥头到门口那几步路淋的：进屋时还挂着，四个回合内会干。
    statusEffects: [
      drenched(
        "从桥头到门口那几步路，雨灌满了衣领；现在肩膀还在往下洇水。",
        "旧外套肩头洇着深色，毡帽边沿塌了一圈，鞋面上全是泥点。",
        3,
      ),
    ],
    items: [
      {
        itemSeq: 20,
        name: "补过的旧外套",
        kind: "armor",
        kindLabel: "护甲",
        reads: [{ label: "格挡", value: 1 }],
        look: "肩膀补过一块颜色对不上的布，袖口磨出了毛边；下摆长到膝盖，走路时扫着地。",
        wearableSlot: { key: "armor", label: "护甲" },
        wornSlot: { key: "armor", label: "护甲" },
      },
      {
        itemSeq: 21,
        name: "小秤",
        kind: "accessory",
        kindLabel: "饰品",
        reads: [],
        look: "一杆巴掌长的黄铜小秤，秤盘缺了一角，秤星被手摸得发亮；盐贩子的招牌也是他的家伙。",
        wearableSlot: { key: "accessory", label: "饰品" },
        wornSlot: { key: "accessory", label: "饰品" },
      },
    ],
  }),
};

const wennaForm = "人类:中年女人，肩膀宽，左手少一截小指；围裙上全是灶灰与油渍。";
const gottForm = "人类:瘦小，戴一顶补过的毡帽，鼻子尖，笑起来露出缺牙。";

/** 展示名规则：称呼唯一就用它，撞名标记 unnamed。 */
function addressOf(name: string, taken: readonly string[]) {
  return taken.filter((entry) => entry === name).length === 1
    ? { name, unnamed: false }
    : { name, unnamed: true };
}

/** 起过称呼之后的炉厅：卡面标题换成旅人的叫法。 */
function hearthRoomCalled(calls: readonly [string, string]) {
  const taken = [viewer.name, ...calls];
  return {
    ...hearthRoom,
    actors: [
      travelerOnStage,
      { ...wennaOnStage, ...addressOf(calls[0], taken) },
      { ...gottOnStage, ...addressOf(calls[1], taken) },
    ],
  };
}

/** 「称呼」账本：两条自起的称呼。 */
function calledRows(calls: readonly [string, string]) {
  return [
    {
      name: calls[0],
      signatureSeq: 2,
      form: wennaForm,
      source: "self" as const,
      learnedAt: "炉厅",
    },
    { name: calls[1], signatureSeq: 3, form: gottForm, source: "self" as const, learnedAt: "炉厅" },
  ];
}

/**
 * 三个舞台连成一个环：炉厅 ↔ 灶房 ↔ 后院（照种子里那三条双向通道）。
 *
 * 按旅人的认知给：种子里没有一条以他为观察者的 `signatureNames`，所以另外两个人
 * 只有未命名展示与各自的签名序号。
 */
const hearthRoom = {
  id: "st1",
  stageSeq: 4,
  name: "炉厅",
  environment:
    "炉厅是客栈进门的一间暖屋，屋顶低矮，梁上挂着熏黑的铁钩，空气里混着柴烟、酒渍与湿衣的潮气。三张桌子拼在屋子中央，几把长凳围着，靠墙的长凳有一条腿垫着碎砖；墙上钉着一张发霉的皮纸。后墙砌着炉膛，柜台靠墙，一侧的皮帘矮门通向灶房，另一侧的店门通往后院；楼梯通向封死的楼上。窗外雨声不断，屋里的光只够看清桌面与人影。",
  // 两处放着道具：锚点上有东西时，画布上要多压一张写着那件东西的牌。
  // 炉膛放两件是为了看到「共 2 件」那一档；柜台只放一件，与它当对照。
  anchors: [
    {
      key: "hearth",
      name: "炉膛",
      look: "石砌的炉膛，旁边堆着几根柴。",
      situation: "炉火压得很低，半湿的柴偶尔爆出一声轻响。",
      description: "烟道砌进后墙里，没有能关的挡板。",
      items: [
        {
          itemSeq: 22,
          name: "火钳",
          kind: "special",
          kindLabel: "特殊道具",
          reads: [],
          look: "炉膛边立着的一把铁火钳，钳口被烧得发蓝，柄上缠着防烫的麻布。",
        },
        {
          itemSeq: 23,
          name: "半湿的柴",
          kind: "material",
          kindLabel: "材料",
          reads: [{ label: "数量", value: 3 }],
          look: "炉膛边靠着的一小捆柴，外层被雨水洇透了，只有靠近火的一头还是干的。",
        },
      ],
      passages: [],
    },
    {
      key: "counter",
      name: "柜台",
      look: "靠墙的旧木柜台，台面被手肘磨得发亮。",
      situation: "柜台后堆着几只封口的陶罐。",
      description: "柜台背面钉着两道加厚横木，底下钉死了一只暗格。",
      items: [
        {
          itemSeq: 24,
          name: "封口的陶罐",
          kind: "special",
          kindLabel: "特殊道具",
          reads: [],
          look: "柜台下摸出来的一只粗陶罐，罐口用蜡和布封死；摇一摇，里面有细碎的沙响，听着不像盐。",
        },
      ],
      passages: [],
    },
    {
      key: "door",
      name: "店门",
      look: "通往后院的木门。",
      situation: "门板被雨点砸得直响，门缝里渗进冷风和泥水。",
      description: "门闩装在外侧，屋里这面只有一道顶门杠的凹槽。",
      items: [],
      passages: [
        {
          stageId: "st3",
          stageSeq: 6,
          name: null,
          displayLabel: "未探明地点",
          passage: "open" as const,
        },
      ],
    },
    {
      key: "kitchen-door",
      name: "灶房门",
      look: "柜台侧面一道钉着皮帘的矮门，帘子被烟熏得发硬。",
      situation: "门后飘出灶灰与热汤的气味。",
      items: [],
      passages: [
        {
          stageId: "st2",
          stageSeq: 5,
          name: null,
          displayLabel: "未探明地点",
          passage: "open" as const,
        },
      ],
    },
  ],
  actors: [travelerOnStage, wennaOnStage, gottOnStage],
  // 两条通道都还没走过：认得出方向，名字与人数都还不知道。
  exits: [
    { stageId: "st2", name: null, stageSeq: 5, displayLabel: "未探明地点", headcount: null },
    { stageId: "st3", name: null, stageSeq: 6, displayLabel: "未探明地点", headcount: null },
  ],
  sealedExits: [],
};

/** 一条挂在谁身上的效果；mock 里用不到时长之外的东西，读数与可见性照本写。 */
type Effect = GameView["viewer"]["statusEffects"][number];

/** 后院的雨每轮都往人身上施予一次，时长 4：站在雨里就一直是湿的。 */
function drenched(content: string, appearance: string, duration: number): Effect {
  return {
    key: "drenched",
    name: "淋湿",
    content,
    duration,
    appearance,
    mode: "static",
    participatesInAppearance: true,
    stats: [],
    turnReads: [],
  };
}

/** 舞台上只有自己时的那一条：两个 NPC 留在炉厅，不跟着投影出来。 */
function playerActor(appearance: string, statusEffects: Effect[] = []) {
  return {
    actorId: "t1",
    signatureId: "s3",
    signatureSeq: 1,
    unnamed: false,
    name: "无名旅人",
    appearance,
    form: "人类:中等身量，兜帽压得很低，只看得见下巴和一段发白的嘴唇。",
    self: true,
    alive: true,
    sheet: { ...selfSheet(viewer), statusEffects },
  };
}

const kitchen = {
  id: "st2",
  stageSeq: 5,
  name: "灶房",
  environment:
    "灶房比炉厅更暖也更低矮，屋梁低得抬手就能碰到，整间屋子被灶火与汤水的水汽熏得发潮；屋顶一块补过的瓦还在漏雨，水滴落在墙角的泥地上。石灶、水缸和挂风干菜的木架沿墙排开，梁上覆着一层灶灰。侧面一道皮帘矮门通回炉厅，后墙的木门通往后院。",
  anchors: [
    {
      key: "stove",
      name: "灶台",
      look: "石砌的灶台，灶灰堆到台沿。",
      situation: "铁锅里坐着热水，水在小声地响。",
      description: "铁锅砌死在灶里，提不下来。",
      items: [],
      passages: [],
    },
    {
      key: "water-vat",
      name: "水缸",
      look: "墙角的一口大陶缸，缸沿搭着一只木瓢。",
      situation: "水面浮着一层灰。",
      description: "缸底埋进土里半尺，搬不动。",
      items: [],
      passages: [],
    },
    {
      key: "kitchen-door",
      name: "皮帘矮门",
      look: "侧面一道钉着皮帘的矮门，帘子被烟熏得发硬。",
      situation: "门后传来炉厅的说话声。",
      description: "皮帘后面那道门没有门闩，只靠帘子挡烟。",
      items: [],
      passages: [
        {
          stageId: "st1",
          stageSeq: 4,
          name: "炉厅",
          displayLabel: "炉厅",
          passage: "open" as const,
        },
      ],
    },
    {
      key: "kitchen-back-door",
      name: "后门",
      look: "灶房后墙的木门。",
      situation: "门闩着，门缝里灌进雨水，门口铺着一块湿透的麻袋。",
      description: "门闩装在外侧，从屋里只能用麻袋顶住门脚。",
      items: [],
      passages: [
        {
          stageId: "st3",
          stageSeq: 6,
          name: null,
          displayLabel: "未探明地点",
          passage: "open" as const,
        },
      ],
    },
  ],
  actors: [playerActor(viewer.appearance)],
  exits: [
    { stageId: "st1", name: "炉厅", stageSeq: 4, displayLabel: "炉厅", headcount: 2 },
    { stageId: "st3", name: null, stageSeq: 6, displayLabel: "未探明地点", headcount: null },
  ],
  sealedExits: [],
};

/** 淋过雨之后的样子：外观跟着换一段，身上那条「淋湿」也在面板里。 */
const drenchedInYard = "雨水顺着领口往里灌，衣料贴在皮肤上，手指开始不太听使唤。";
const drenchedInYardAppearance = "斗篷下摆滴着水，帽檐压在眉上，袖口和靴面全湿透了。";

const wetAppearance =
  "斗篷的下摆吸饱了水，沉得贴在小腿上，走一步甩出一串水珠；兜帽压得更低，水顺着帽檐滴进领口，袖口和靴面全在滴水。";

const yard = {
  id: "st3",
  stageSeq: 6,
  name: "后院",
  environment:
    "后院在客栈屋后，泥地被人踩得发软，空气里全是湿泥和柴烟的味道。院子不大，柴棚、晾绳与院角的灰堆占了大半；坡下能看见断开的老桥、露出水面的桥桩，以及从缺口底下翻上来的水声。屋檐下并排两道门通向屋里与灶房，坡上压着低低的雾气。",
  anchors: [
    {
      key: "yard-door",
      name: "檐下的门",
      look: "屋檐下通回屋里的木门，门板被水泡得发黑。",
      situation: "门槛下积着一小片泥。",
      description: "门轴嵌在外侧，从院子里能卸下门板。",
      items: [],
      passages: [
        {
          stageId: "st1",
          stageSeq: 4,
          name: "炉厅",
          displayLabel: "炉厅",
          passage: "open" as const,
        },
      ],
    },
    {
      key: "yard-kitchen-door",
      name: "皮帘门",
      look: "屋檐下另一道钉着皮帘的窄门。",
      situation: "门缝里透出灶火的红。",
      items: [],
      passages: [
        {
          stageId: "st2",
          stageSeq: 5,
          name: "灶房",
          displayLabel: "灶房",
          passage: "open" as const,
        },
      ],
    },
    {
      key: "wood-shed",
      name: "柴棚",
      look: "院角歪着的木架棚子，棚顶有破洞，柴禾堆在下面。",
      description: "棚架有半边陷在泥里，一动就晃。",
      items: [],
      passages: [],
    },
    {
      key: "ash-pile",
      name: "灰堆",
      look: "院角一堆发黑的灰，里面混着几块没烧尽的骨头。",
      description: "灰堆底下的土烧结成硬壳，铲不动。",
      items: [],
      passages: [],
    },
    {
      key: "bridge-head",
      name: "桥头",
      look: "坡下断桥的桥头，石墩还在，桥面缺了一段；桥桩露出水面，断口齐得像被锯过。",
      items: [],
      passages: [],
    },
  ],
  actors: [playerActor(wetAppearance, [drenched(drenchedInYard, drenchedInYardAppearance, 4)])],
  exits: [
    { stageId: "st1", name: "炉厅", stageSeq: 4, displayLabel: "炉厅", headcount: 2 },
    { stageId: "st2", name: "灶房", stageSeq: 5, displayLabel: "灶房", headcount: 0 },
  ],
  sealedExits: [],
};

/** 认得的人：一条也没有——旅人是生客。 */

/** 断桥客栈这三座舞台的定数：名字与序号。 */
const STAGES = {
  st1: { name: "炉厅", stageSeq: 4, displayLabel: "炉厅" },
  st2: { name: "灶房", stageSeq: 5, displayLabel: "灶房" },
  st3: { name: "后院", stageSeq: 6, displayLabel: "后院" },
} as const;

/** 三条通道都两头通：炉厅 ⇄ 灶房、炉厅 ⇄ 后院、灶房 ⇄ 后院。 */
const PASSAGES = [
  ["st1", "st2", "open"],
  ["st2", "st1", "open"],
  ["st1", "st3", "open"],
  ["st3", "st1", "open"],
  ["st2", "st3", "open"],
  ["st3", "st2", "open"],
] as const;

/** 一屏的已知世界：这三条通道两头都通，所以只报去过哪几处。 */
const worldOf = (visited: { stageId: string; headcount: number }[]) =>
  knownWorldOf({ stages: STAGES, visited, passages: PASSAGES });

export const innFixtures = {
  /** 开局：旧斗篷与围巾都在身上，三个人都在炉厅；两个出口都开着。 */
  active: {
    game,
    // 公共事件流走到第几条：与这一份的「记录」对得上（36 条）。
    messageCursor: 36,
    viewer,
    stage: hearthRoom,
    names: [],
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /** 轮到旅人：投影同开局，下一格是他。 */
  ready: {
    game: { ...game, version: 4 },
    messageCursor: 36,
    viewer,
    stage: hearthRoom,
    names: [],
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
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
    stage: hearthRoom,
    names: [],
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /**
   * 换装之后：羊毛斗篷上身，旧斗篷与围巾退回背包。
   *
   * 与开局的差别有三处：外观文本、版本号、哪件带着「穿在哪」。包里的东西一件不少。
   */
  changed: {
    game: { ...game, version: 7 },
    messageCursor: 8,
    viewer: {
      ...viewer,
      items: dressedItems,
      // 羊毛斗篷 2 点格挡。
      finals: [
        { key: "damage", label: "伤害", value: 10 },
        { key: "block", label: "格挡", value: 2 },
      ],
      appearance:
        "干燥的羊毛斗篷披在肩上，领口的补丁朝外，下摆还带着旧行李的褶子；脖子上留着一道被湿围巾勒出的红痕；靴子上的泥干成了壳，走路时几乎没有声音。",
    },
    stage: hearthRoom,
    names: [],
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /** 记过称呼之后：卡面换成旅人自己的叫法，称呼账上多两条。 */
  named: {
    game: { ...game, version: 5 },
    messageCursor: 36,
    viewer,
    stage: hearthRoomCalled(["掌柜的", "盐贩子"]),
    names: calledRows(["掌柜的", "盐贩子"]),
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /**
   * 两个人都被叫成同一个称呼：标题一样，标记 unnamed。
   *
   * 重名是合法认知，引擎不逼人编后缀（`docs/naming.md`）。
   */
  sameName: {
    game: { ...game, version: 6 },
    messageCursor: 36,
    viewer,
    stage: hearthRoomCalled(["客人", "客人"]),
    names: calledRows(["客人", "客人"]),
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /**
   * 推开皮帘进了灶房：只有自己跟过来，地图上多了一个走过的舞台。
   *
   * 炉厅那两个人留在原处，所以画布上只剩一张卡：投影只画当前舞台在场的人。
   */
  kitchen: {
    game: { ...game, version: 8 },
    messageCursor: 3,
    viewer,
    stage: kitchen,
    names: [],
    knownWorld: worldOf([
      { stageId: "st1", headcount: 2 },
      { stageId: "st2", headcount: 0 },
    ]),
  },

  /**
   * 三个舞台同时推进：`lanes` 一车道一舞台，所以键上是三个人。
   *
   * 旅人认得温娜了，本舞台这位写称呼；灶房与后院那两个不在他眼前，只有 `??`。
   */
  lanes: {
    game: { ...game, version: 10 },
    messageCursor: 0,
    viewer,
    stage: hearthRoomCalled(["温娜", "盐贩子"]),
    names: calledRows(["温娜", "盐贩子"]),
    knownWorld: worldOf([{ stageId: "st1", headcount: 3 }]),
  },

  /**
   * 走进了后院：雨把这一身淋透，外观跟着换一段。
   *
   * 三个舞台都走过一遍，地图上那三条边因此都连着；画布上仍只有自己。
   */
  yard: {
    game: { ...game, version: 9 },
    messageCursor: 4,
    viewer: {
      ...viewer,
      appearance: wetAppearance,
      statusEffects: [drenched(drenchedInYard, drenchedInYardAppearance, 4)],
    },
    stage: yard,
    names: [],
    knownWorld: worldOf([
      { stageId: "st1", headcount: 2 },
      { stageId: "st2", headcount: 0 },
      { stageId: "st3", headcount: 0 },
    ]),
  },
} satisfies Record<string, GameView>;

/** 断桥客栈在 mock 里的几种样子：状态名就是目录里的深链接。 */
export type InnState = keyof typeof innFixtures;

/**
 * 炉厅那一刻的公共事件流（「记录」浮窗的内容）：写法照引擎，`say` 是「甲对乙说：…」，
 * `whisper` 只有目标收得到，`equip` / `unequip` 各一行、外观重算一条；都带真名。
 *
 * 记名字不产生公共事件，所以开局与记过称呼之后都停在同一条。
 */
const activeHistory: GameMessage[] = [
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
  message(27, "appearance", "无名旅人的可见外观变了：旧斗篷外多了一枚贴在腰上的旧骨片。", {
    sourceActorId: "t1",
  }),
  message(28, "whisper", "戈特对无名旅人耳语：那枚骨头别让旁人看见。", {
    sourceActorId: "g1",
    targetActorId: "t1",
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
];

export const innHistory = {
  active: activeHistory,
  ready: activeHistory,
  changed: [
    message(1, "environment_change", "雨把门板砸得直响，炉膛里的火压得很低。"),
    message(2, "say", "温娜对无名旅人说：「门关上。风把火吹歪了。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
    }),
    message(3, "announce", "温娜公开说：今夜谁都别上楼。", { sourceActorId: "w1" }),
    // 换装的两行：穿脱一条（谁把什么穿到哪个槽），外观重算一条（带新外观全文）。
    message(4, "equip", "无名旅人穿上了羊毛斗篷（护甲）。", { sourceActorId: "t1" }),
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
    }),
  ],
  // 这一档只演手牌滚动，不铺记录。
  packed: [],
  // 记名字不产生公共事件：认得谁只是自己的账，事件流停在同一条。
  named: activeHistory,
  sameName: activeHistory,
  // 走进灶房：位移落在到达地，所以这几行都记在 `st2` 上。
  kitchen: [
    message(1, "move", "无名旅人推开皮帘矮门，进了灶房。", {
      sourceActorId: "t1",
      stageId: "st2",
    }),
    message(2, "environment_change", "灶房里锅还坐着，水在小声地响；漏雨滴在水缸边的泥地上。", {
      stageId: "st2",
    }),
    message(3, "say", "皮帘外传来温娜的声音：「别动那口锅。」", {
      sourceActorId: "w1",
      targetActorId: "t1",
      stageId: "st2",
    }),
  ],
  // 走进后院：淋湿不是玩家动作，是舞台施予之后重算外观那一条。
  yard: [
    message(1, "move", "无名旅人推开店门，走进了后院。", {
      sourceActorId: "t1",
      stageId: "st3",
    }),
    message(2, "environment_change", "雨点落在泥地上，院子里的水很快没过了鞋面。", {
      stageId: "st3",
    }),
    message(3, "appearance", "无名旅人的可见外观变了：斗篷下摆吸饱了水，贴在腿上滴水。", {
      sourceActorId: "t1",
      stageId: "st3",
    }),
    message(4, "environment_change", "檐下的门被风推了一下，门槛下的泥水又涨了一层。", {
      stageId: "st3",
    }),
  ],
  // 多车道那一屏不改时间线：只验证键上的名单，记录留空。
  lanes: [],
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
    clock: sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content,
    createdAt: `2026-02-01T21:${String(sequence).padStart(2, "0")}:00.000Z`,
    ...extra,
  };
}

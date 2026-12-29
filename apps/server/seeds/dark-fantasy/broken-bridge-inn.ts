import { formatForm } from "../../src/game/agents/appearance/form";
import type { Script } from "../assemble";
import { GLOBAL_RULES } from "../global-rules";
import { renderFunctionPrompts } from "./agents";
import { DARK_FANTASY_SETTING } from "./campaign";

/**
 * 世界职能宪法在这一刻定档：清单里的每个职能装配一次。
 *
 * 装配只发生在这里，建局时随 `World` 存库，运行时原样取用；之后的代码或内容改动
 * 不会影响已存在的局。
 */

/**
 * 剧本「断桥客栈」：黑暗奇幻战役下的第三个故事切片，服务对话、外观通知、舞台连通与
 * 角色认知的验证。
 *
 * 三个能开口的人、一场把路封死的雨、三处连成环的舞台：炉厅与灶房在屋里，后院在雨里。
 * 炉厅的柜台上放着一只封口的陶罐：拾取要验的是「道具在锚点上」这个状态——罐子离开柜台
 * 之前，画布上就压着一张写着它的牌；拾走之后锚点还在，牌没了。没有机关：三条通道开局
 * 就开着，连通性因此可以原样读出来。玩家随身的衣物、饰品与一柄防身短刀是另一条线：
 * 换装是外观通知链路的入口，武器槽与「挥击由穿戴着的那件借出」也靠它。
 */
export const BROKEN_BRIDGE_INN: Script = {
  contentVersion: "broken-bridge-inn.v17",
  key: "broken-bridge-inn",
  name: "断桥客栈的故事",
  functionPrompts: renderFunctionPrompts({
    campaignSetting: DARK_FANTASY_SETTING,
    globalRules: GLOBAL_RULES,
  }),
  profile: `这局故事的世界是断桥客栈：一座断了的老桥、一场下不完的雨、三个被同一场雨困住的人。客栈能走的地方只有炉厅、灶房和后院；屋外的路被雨和断桥截断，桥对岸的动静不属于这一局。`,
  stages: [
    {
      key: "hearth-room",
      name: "炉厅",
      profile: `**历史**: 断桥客栈开在河谷旧桥的北头。桥断了以后，过河的人要绕两天山路；走不动的、等不起的，才在这里落脚。黑疖病最盛时，客栈替镇上收过路人的钱，也替他们烧过尸体。瘟疫过去，桥没有再修，客栈也没有关门。
**陈设**: 炉厅是客栈的门面：炉膛、柜台、三张拼起来的桌子，柜台侧面一道皮帘矮门通向灶房，另一头的店门通往后院。炉膛的烟道砌进后墙里，没有能关的挡板；柜台背面钉着两道加厚横木，底下钉死了一只暗格；店门的门闩装在外侧，屋里这面只有一道顶门杠的凹槽。楼上的客房早已封死，梯口的布帘后面只有灰。
**职能**: 本舞台不裁决机关，也不替故事收尾。出现有人从通往后院的「店门」离开（也就是推门走进雨里），或“炉厅里的人已经全部睡下”的见证时，必须向世界报告这条事实，由世界裁决后续后果；除此之外，让屋里的人继续说话。`,
      environment:
        "炉厅是客栈进门的一间暖屋，屋顶低矮，梁上挂着熏黑的铁钩，空气里混着柴烟、酒渍与湿衣的潮气。三张桌子拼在屋子中央，几把长凳围着，靠墙的长凳有一条腿垫着碎砖；墙上钉着一张发霉的皮纸。后墙砌着炉膛，柜台靠墙，一侧的皮帘矮门通向灶房，另一侧的店门通往后院；楼梯通向封死的楼上。窗外雨声不断，屋里的光只够看清桌面与人影。",
      anchors: [
        {
          key: "hearth",
          name: "炉膛",
          look: "石砌的炉膛，旁边堆着几根柴。",
          situation: "炉火压得很低，半湿的柴偶尔爆出一声轻响。",
        },
        {
          key: "counter",
          name: "柜台",
          look: "靠墙的旧木柜台，台面被手肘磨得发亮。",
          situation: "柜台后堆着几只封口的陶罐。",
          // 台上这一只拿得走：拾取的验证从「锚点上有道具」这一步开始。
          items: [
            {
              key: "sealed-jar",
              name: "封口的陶罐",
              look: "一只粗陶罐，罐口用蜡和布封死，罐身沉甸甸的。",
              description: "从柜台底下摸出来的；摇一摇，里面有细碎的沙响，听着不像盐。",
              kind: "special" as const,
              count: 1,
            },
          ],
        },
      ],
      gates: [
        {
          key: "door",
          name: "店门",
          situation: "门板被雨点砸得直响，门缝里渗进冷风和泥水。",
          scenery: {
            key: "scenery-door",
            name: "店门",
            look: "通往后院的木门。",
            kind: "scenery" as const,
          },
        },
        {
          key: "kitchen-door",
          name: "皮帘矮门",
          situation: "门后飘出灶灰与热汤的气味。",
          scenery: {
            key: "scenery-kitchen-door",
            name: "皮帘矮门",
            look: "柜台侧面一道钉着皮帘的矮门，帘子被烟熏得发硬。",
            kind: "scenery" as const,
          },
        },
      ],
      // 环境、报告与施予：烘干是这一局验证动态结算的入口。
      actions: [
        "submit_environment",
        "notify_world",
        "apply_status_effect",
        "update_anchor",
        "update_gate",
      ],
      openingBriefing: [
        {
          key: "task",
          label: "当前状态与持续要求",
          value: `炉火压得很低，却一直够把湿衣烘干。
每一轮，给「同舞台角色」里还带着湿冷的人施予「烘干」；已经干爽的不必再给。
烘干：key：warmed；名字：烘干；规则文本：「炉火烘进衣料，身上那条湿冷被逼出来，到这一刻就不在身上了；这份余温还留着。」；结算：agent；可见外观：「衣料干爽，边角还带着炉火的余温。」
时长按湿透程度推：表面先干、里子最后；越厚越慢，灌饱水的更慢。`,
        },
      ],
    },
    {
      key: "kitchen",
      name: "灶房",
      profile: `**历史**: 客栈的灶房，炉火从没真正熄过。黑疖病那年，温娜在这里烧水、煮汤、烫洗干净每一块裹尸布，也在这里守着后院那堆火。瘟疫过去，灶台上的锅照旧坐着，只是再没有人排队领汤。
**陈设**: 石砌的灶台与铁锅，铁锅砌死在灶里，提不下来；墙角一口水缸，缸底埋进土里半尺，搬不动；挂风干菜的木架；侧面一道皮帘矮门通回炉厅，皮帘后面那道门没有门闩，只靠帘子挡烟；后墙的木门通往后院，门闩装在外侧，从屋里只能用麻袋顶住门脚。
**职能**: 本舞台只维护 environment：谁进来、谁出去改的是别的舞台的陈设，这里只写灶房此刻看得见的样子，不向世界报告。`,
      environment:
        "灶房比炉厅更暖也更低矮，屋梁低得抬手就能碰到，整间屋子被灶火与汤水的水汽熏得发潮；屋顶一块补过的瓦还在漏雨，水滴落在墙角的泥地上。石灶、水缸和挂风干菜的木架沿墙排开，梁上覆着一层灶灰。侧面一道皮帘矮门通回炉厅，后墙的木门通往后院。",
      anchors: [
        {
          key: "stove",
          name: "灶台",
          look: "石砌的灶台，灶灰堆到台沿。",
          situation: "铁锅里坐着热水，水在小声地响。",
        },
        {
          key: "water-vat",
          name: "水缸",
          look: "墙角的一口大陶缸，缸沿搭着一只木瓢。",
          situation: "水面浮着一层灰。",
        },
      ],
      gates: [
        {
          key: "kitchen-door",
          name: "皮帘矮门",
          situation: "门后传来炉厅的说话声。",
          scenery: {
            key: "scenery-kitchen-stove-door",
            name: "皮帘矮门",
            look: "侧面一道钉着皮帘的矮门，帘子被烟熏得发硬。",
            kind: "scenery" as const,
          },
        },
        {
          key: "kitchen-back-door",
          name: "后门",
          situation: "门闩着，门缝里灌进雨水，门口铺着一块湿透的麻袋。",
          scenery: {
            key: "scenery-kitchen-back-door",
            name: "后门",
            look: "灶房后墙的木门。",
            kind: "scenery" as const,
          },
        },
      ],
      actions: ["submit_environment", "update_anchor", "update_gate"],
    },
    {
      key: "yard",
      name: "后院",
      profile: `**历史**: 客栈的后院，柴棚、晾绳与一座烧过东西的灰堆。黑疖病那年，温娜把丈夫和两个帮工拖到这里，一把火烧了三天；灰堆至今没清干净。院外的坡下就是断桥的桥头，桥面缺了一段，水声常年从缺口底下翻上来。
**陈设**: 泥地、歪着的柴棚、院角那座发黑的灰堆，以及坡下露出水面的桥桩；灰堆底下的土烧结成硬壳，铲不动。屋檐下并排两道门：通回炉厅的那道门轴嵌在外侧，从院子里能卸下门板；另一道钉着皮帘、门后就是灶房。
**职能**: 你按记忆里交给你的任务处理这座院子：任务说什么，你就用手头的能力照办；任务没说的，你只维护眼前看得见的样子。天时、雨雪这类会变的东西不在陈设里。`,
      environment:
        "后院在客栈屋后，泥地被人踩得发软，空气里全是湿泥和柴烟的味道。院子不大，柴棚、晾绳与院角的灰堆占了大半；坡下能看见断开的老桥、露出水面的桥桩，以及从缺口底下翻上来的水声。屋檐下并排两道门通向屋里与灶房，坡上压着低低的雾气。",
      // 天气与持续要求不写进环境：环境只写现象，开场简报在第一次回合合成进去。
      openingBriefing: [
        { key: "weather", label: "天气", value: "一直在下雨，院子里没有一处遮挡" },
        {
          key: "task",
          label: "当前状态与持续要求",
          value: `雨里站着的活物会被淋透。
每一轮，给「同舞台角色」里每一个活物施予「淋湿」。
淋湿：key：drenched；名字：淋湿；规则文本：「雨水顺着领口往里灌，衣料贴在皮肤上，手指开始不太听使唤。」；结算：static；时长：4；可见外观：「衣服湿透贴在身上，发梢和袖口都在滴水。」`,
        },
      ],
      gates: [
        {
          key: "yard-door",
          name: "檐下的门",
          situation: "门槛下积着一小片泥。",
          scenery: {
            key: "scenery-yard-door",
            name: "檐下的木门",
            look: "屋檐下通回屋里的木门，门板被水泡得发黑。",
            kind: "scenery" as const,
          },
        },
        {
          key: "yard-kitchen-door",
          name: "皮帘门",
          situation: "门缝里透出灶火的红。",
          scenery: {
            key: "scenery-yard-kitchen-door",
            name: "窄皮帘门",
            look: "屋檐下另一道钉着皮帘的窄门。",
            kind: "scenery" as const,
          },
        },
      ],
      anchors: [
        {
          key: "wood-shed",
          name: "柴棚",
          look: "院角歪着的木架棚子，棚顶有破洞，半边陷在泥里，柴禾堆在下面。",
        },
        {
          key: "ash-pile",
          name: "灰堆",
          look: "院角一堆发黑的灰，里面混着几块没烧尽的骨头。",
        },
        {
          key: "bridge-head",
          name: "桥头",
          look: "坡下断桥的桥头，石墩还在，桥面缺了一段；桥桩露出水面，断口齐得像被锯过。",
        },
      ],
      actions: ["submit_environment", "apply_status_effect", "update_anchor", "update_gate"],
    },
  ],
  // 三处舞台连成一个环：炉厅 ↔ 灶房 ↔ 后院 ↔ 炉厅。全部开局打开，
  // 连通性测试不必先解机关；后院的「淋湿」因此随时可以踩进去。
  passages: [
    {
      from: "hearth-room",
      to: "yard",
      fromGate: "door",
      toGate: "yard-door",
      forward: "open",
      backward: "open",
    },
    {
      from: "hearth-room",
      to: "kitchen",
      fromGate: "kitchen-door",
      toGate: "kitchen-door",
      forward: "open",
      backward: "open",
    },
    {
      from: "kitchen",
      to: "yard",
      fromGate: "kitchen-back-door",
      toGate: "yard-kitchen-door",
      forward: "open",
      backward: "open",
    },
  ],
  actors: [
    {
      stageKey: "hearth-room",
      key: "wenna",
      name: "温娜",
      profile: `**历史**: 你是断桥客栈的掌柜，在这间炉厅里烧了二十多年火。黑疖病那年，你的丈夫和两个帮工先后病死，你一个人把客栈撑到现在。桥断了以后，过河的人少了，你还是每天添柴、擦桌子、收下每一个走不动的客人。
**性格**: 硬气、务实、嘴不软；你不怕穷人，也不怕醉汉，只怕有人赖账或上楼。
**说话习惯/口音**: 河谷北岸的口音，说话直，句子短，不绕弯子；叫客人“客人”，不叫名字；说到死去的丈夫时会停一下，再换个话题。
**手段/路数**: 一双在灶前站了二十年的手、一串钥匙和一本旧账；你能把醉汉拖出门，也能把一锅汤分成三碗。
**戒备**: 有人绕到柜台后面、伸手翻账本、往后院或灶房乱闯、或问起桥是怎么断的，你先把手按在柜台上，再问他想不想住店。
**禁忌**: 楼上的客房早已封死，不许任何人上去；也不许人在炉厅里吹口哨、动柜台下的陶罐或翻后院的灰堆。对方没碰到这些事就不主动提。
**最爱**: 满屋子的说话声、雨点打在屋顶上的声音、桥重新通的那一天。
**秘密**: 桥不是自己塌的；这件事你从不主动提，被追问时只挡回去。`,
      openingBriefing: `雨把最后一批客人困在炉厅。你只想让这一夜平安过去：先收钱，再添柴；楼上的客房早已封死，别让任何人上去，也别让任何人问起桥。柜台下的陶罐和账本不给人碰；后院的灰堆和灶房的后门，也不该有客人自己去碰。那个披斗篷的是刚进门的生客，你不知道他的真名；盐贩子你叫他戈特，他在这里赖了三天。`,
      signature: {
        form: formatForm(
          "人类",
          "中年女人，肩膀宽，左手少一截小指；灰白头发用一根木簪别在脑后，围裙上全是灶灰、油渍与旧血印。",
        ),
        appearance:
          "灰白的头发用一根木簪别在脑后，肩膀宽，左手少一截小指；粗布围裙上全是灶灰、油渍和洗不掉的旧血印。她站在柜台后面时，像一件用旧了但还没坏的家具。",
      },
      hp: 18,
      stats: { maxHp: 18, strength: 10, wisdom: 8, agility: 3, damage: 0, block: 0 },
      inventory: [],
      // 三个人都会公开说话、耳语、向全屋宣告；没有武器，肉搏只作退路。
      actions: ["say", "whisper", "announce", "wait", "brawl"],
    },
    {
      stageKey: "hearth-room",
      key: "gott",
      name: "戈特",
      profile: `**历史**: 你是沿河谷贩盐的戈特，靠一杆秤和一张嘴走南闯北。三天前你赶到断桥，桥面塌了，你只身上了北岸，被雨困在这间炉厅里。
**性格**: 热络、爱打听、算得精；最怕别人看出你急。
**说话习惯/口音**: 河谷下游的口音，健谈，热络时叫人“老兄”“掌柜的”；谈到钱时声气低下来。
**手段/路数**: 一杆小秤、一沓欠条和讨价还价的本事；你打不过壮汉，但能把话说得让人先动手。
**戒备**: 有人问你的骡子和货、或要看你随身的褡裢，你先笑，再把话题拐到天气和桥上；被堵住时，你把桌子挡在中间。
**禁忌**: 不骗病人和孩子；不把盐卖给正在发烧的人家。
**最爱**: 热汤、干净的床、别人先开口讲自己的事。
**秘密**: 你的骡子和货不是被雨困在南岸的；你不敢回去，也不敢让人验货，别让人看出你急。`,
      openingBriefing: `你被雨困在炉厅三天，嘴里说货在河对岸，钱却一天比一天少。你想从新来的披斗篷的那里问出桥能不能过、路上有没有关卡，也想把手里最后一点盐卖个好价。掌柜的你叫她温掌柜，她不好糊弄；别让她提起你的账。后院和灶房你早看过了：院子里的雨比门口更冷，灶房那口锅倒是能蹭一碗热的。`,
      signature: {
        form: formatForm(
          "人类",
          "瘦小，戴一顶补过的毡帽，一件过长的旧外套总裹在身上；鼻子尖，笑起来露出缺牙。",
        ),
        appearance:
          "补过三次的毡帽压得很低，瘦小的身子裹在一件过长的旧外套里；腰间挂着一杆小秤和一只磨破的褡裢，手指被盐渍咬得发白。",
      },
      hp: 14,
      stats: { maxHp: 14, strength: 6, wisdom: 8, agility: 6, damage: 0, block: 0 },
      // 淋着雨进屋的第一件事：这套衣服会湿，然后会干。外观链路的现成例子。
      statusEffects: [
        {
          key: "drenched",
          name: "淋湿",
          content: "从桥头到门口那几步路，雨灌满了衣领；现在肩膀还在往下洇水。",
          appearance: "旧外套肩头洇着深色，毡帽边沿塌了一圈，鞋面上全是泥点。",
          duration: 3,
        },
      ],
      inventory: [],
      actions: ["say", "whisper", "announce", "wait", "brawl"],
    },
    {
      stageKey: "hearth-room",
      key: "traveler",
      name: "无名旅人",
      profile: `**历史**: 你是从南边来的旅人，斗篷下只有一身旧衣服和一双走夜路的脚。你要在天亮前过河，去北边的灰墙镇找一个约好的人；桥断了，这个约定就悬在雨里。你没有告诉任何人你的名字，也不打算先说。
**性格**: 谨慎、耐性、话少；你先听，再问，最后才决定说不说真话。
**说话习惯/口音**: 河谷南岸的口音，话少，不主动多说；不想答的事就用“路过”“等人”“明天再说”搪塞过去。
**手段/路数**: 一双走夜路的脚、一副不露声色的脸，和几句能拖住人的话；你不想动手，但知道怎么让人先退一步。
**戒备**: 有人靠近你的斗篷、堵住店门、或追问你在等谁，你先站起来，把凳子挡在身前。
**禁忌**: 不欠人情，也不让人替你付账；不把约好的人的名字说出来。
**最爱**: 干燥的座位、天亮前最安静的那一阵、有人先闭嘴。
**秘密**: 你要等的人不是朋友，是把你送出河谷的人；你不知道他会不会来，也不要主动说出这件事。`,
      openingBriefing: `你在天黑后走进炉厅，斗篷外层还带着雨水的潮气。你要过河，但桥断了；你在等一个约好的人，不想让屋里的人知道他是谁。柜台后那个少了半截小指的女人、屋角那个戴毡帽的瘦子，你都是头一回见，也没有名字可叫；先坐下，听听他们还知道什么。这座客栈只有屋里、灶房和后面那个下雨的院子，院外的桥断了，走不过去。行李底层有一件羊毛斗篷；灰羊毛围巾、一截骨符和一柄短刀也都收在行李里，想换的时候可以取出来。骨符不给人看，短刀只作防身，不到万不得已不抽出来。`,
      signature: {
        form: formatForm(
          "人类",
          "中等身量，脸藏在兜帽的阴影里，脚上一双沾泥的靴子，走路时几乎没有声音。",
        ),
        appearance:
          "半干的旧斗篷一直盖到膝盖，兜帽压得很低，只露出下巴和一段发白的嘴唇；领口空着，脖颈上还留着雨水的凉意；靴子上全是泥，走路时几乎没有声音。",
      },
      hp: 20,
      stats: { maxHp: 20, strength: 10, wisdom: 6, agility: 6, damage: 0, block: 0 },
      // 开局不带状态效果：他的「淋湿」由后院施予。
      isDefaultPlayerActor: true,
      // 开局只穿旧斗篷，饰品槽空着；围巾留在行李里，穿上才改变外观。
      equipment: {
        armor: "old-cloak",
      },
      // 护甲、围巾参与外观，骨符不参与。
      // 武器只有一件、也不上身：它用来验证武器槽与「挥击由穿戴着的那件借出」。
      inventory: [
        {
          key: "old-cloak",
          name: "旧斗篷",
          look: "粗呢斗篷，下摆盖到膝盖，肩缝磨得发白；兜帽的边缘已经卷起。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 1 },
        },
        {
          key: "wool-cloak",
          name: "羊毛斗篷",
          look: "一件羊毛斗篷，领口缝着补丁，还带着旧行李的霉味。",
          description: "从行李底层翻出来的。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 2 },
        },
        {
          key: "grey-wool-scarf",
          name: "灰羊毛围巾",
          look: "一条洗得发白的灰羊毛围巾，末端磨出了毛边，绕在领口时露出一截。",
          kind: "accessory" as const,
          count: 1,
          participatesInAppearance: true,
        },
        {
          key: "hidden-bone-charm",
          name: "贴身的骨符",
          look: "一截巴掌长的旧骨片，用皮绳系在腰上、贴着皮肉；上面刻着几道看不出意思的浅痕。",
          kind: "accessory" as const,
          count: 1,
          participatesInAppearance: false,
        },
        {
          key: "travel-knife",
          name: "短刀",
          look: "一柄裹在油布里的短刀，刀身窄，刃口有几处细小的豁口；刀柄缠着防滑的布条。",
          description: "抽出来时只有一声轻响。",
          kind: "weapon" as const,
          count: 1,
          stats: { damage: 2 },
          // 挥击不是固有动作：穿上这一件才借得出来，脱下就没了。
          actions: ["strike"],
          affixes: {
            strike: [
              {
                key: "slash",
                name: "劈砍",
                content: "短刀贴着肋下斜挑，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
          },
        },
      ],
      // 旅人身上有可换的衣物，所以只有他需要穿脱；另外两人没有可换的东西。
      // 柜台上的陶罐也只有他拿得走：拾取是他一个人的能力，两个 NPC 只当见证。
      // 会走路的也只有他：两个 NPC 留在炉厅，认知与对话的对照才稳定，不靠 LLM 的心情换房间。
      actions: [
        "say",
        "whisper",
        "announce",
        "move",
        "wait",
        "brawl",
        "equip",
        "unequip",
        "pickup",
      ],
    },
  ],
  // 温娜与戈特认识彼此，各有对方的一套称呼；旅人是生客，两个人只凭眼前的穿戴叫他。
  // 旅人这边一条都不给：他谁都不认识，开场只看得见未命名展示与相貌，「认识」要等他自己去认。
  signatureNames: [
    { observer: "wenna", subject: "gott", name: "戈特" },
    { observer: "gott", subject: "wenna", name: "温掌柜" },
    { observer: "wenna", subject: "traveler", name: "披斗篷的" },
    { observer: "gott", subject: "traveler", name: "披斗篷的" },
  ],
  actions: ["notify_stage"],
};

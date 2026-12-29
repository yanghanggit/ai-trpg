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

/** 剧本「枯钟修道院」：黑暗奇幻战役下的第一个故事切片。 */
export const BELL_MONASTERY: Script = {
  contentVersion: "bell-monastery.v27",
  key: "bell-monastery",
  name: "枯钟修道院的故事",
  functionPrompts: renderFunctionPrompts({
    campaignSetting: DARK_FANTASY_SETTING,
    globalRules: GLOBAL_RULES,
  }),
  profile: `这局故事的世界是枯钟修道院：一座被黑疖病掏空的修道院，连同它的墓园、地窖、钟窖、焚尸房、铁闸门与山道。故事之外还有更大的天地，但那不属于这一局。`,
  stages: [
    {
      key: "graveyard",
      name: "墓园",
      profile: `修道院的中庭兼墓园。北面是封死的铁闸门，门上缠着三圈铁链，铁链拴在门内的门闩上，链头从门缝里穿出来；西侧石阶通向下沉的地窖，第九级底下是空的，踩上去会响；东边小屋后是焚尸房，南面斜坡通向乱葬坑。
地面撒过石灰，墓碑之间插着几十块木牌，那是黑疖病最盛时留下的计数，字迹已被雨水泡烂。
南坡的坑沿上搁着一口只压了薄土的棺材，没有人说得清是谁抬来的。`,
      actions: ["submit_environment", "add_anchor", "remove_anchor", "update_anchor"],
      environment:
        "墓园在修道院中庭，一圈倒塌的石墙围着枯草地；石灰在枯草上结出白斑，墓碑之间插着几十块木牌，只剩模糊的日期。北侧是铁闸门，西侧石阶向下通往地窖，东边小屋后是焚尸房，南面斜坡通向乱葬坑。雨气还没散，石阶与坡面都湿滑，风穿过石墙的缺口。",
      gates: [
        {
          key: "lock",
          name: "北侧闸门",
          situation: "铁闸门上缠着三圈铁链，锁孔里塞着蜡。",
          scenery: {
            key: "scenery-graveyard-lock",
            name: "锁孔",
            look: "墓园北侧的铁闸门，门板上的锁孔边缘磨得发亮。",
            kind: "scenery" as const,
          },
        },
        {
          key: "cellar-stairs",
          name: "西侧石阶",
          scenery: {
            key: "scenery-graveyard-cellar-stairs",
            name: "地窖石阶",
            look: "墓园西侧向下的石阶，阶面结着湿泥，尽头没入黑暗。",
            kind: "scenery" as const,
          },
        },
        {
          key: "crematorium-door",
          name: "东侧木门",
          scenery: {
            key: "scenery-graveyard-crematorium-door",
            name: "焚尸房的门",
            look: "东边小屋后一扇通焚尸房的木门，门板被烟熏黑，门缝里飘出焦糊味。",
            kind: "scenery" as const,
          },
        },
        {
          key: "pit-edge",
          name: "坑沿",
          scenery: {
            key: "scenery-pit-edge",
            name: "坑沿",
            look: "南坡塌了半边的坡底，坑沿上搁着一口只压着薄土的棺材；坡能爬上来，却下不去。",
            kind: "scenery" as const,
          },
        },
      ],
    },
    {
      key: "coffin",
      name: "棺材",
      profile: `乱葬坑坑沿的一口棺材，棺盖没有钉死，只压着一层薄土。
黑疖病最盛的四十多天里，死人都被石灰一层层压进南坡的坑里，修士从不用棺材下葬；这口棺材是谁备下的、里面为什么有人，没有人说过。
棺壁内侧刻满符文，刻痕里塞着干涸的黑蜡；钟形花纹当中本该刻名字的地方被指甲抠出一道浅坑。
坑壁陡而松，只有一条塌了半边的土坡通向墓园，只能往上爬，回不去。`,
      actions: ["submit_environment", "add_anchor", "remove_anchor", "update_anchor"],
      environment:
        "棺材停在乱葬坑的坑沿，棺木半陷在薄土里，坑壁陡而松，只有一条塌了半边的土坡通向墓园，只能往上爬，回不去。棺内很窄，肩背抵着两侧棺板，空气里全是土腥与蜡味；内壁的符文在暗处泛出干涸的黑亮，钟形花纹中央被指甲抠出一道浅坑，坑里还剩着黑蜡的碎屑。棺底积着薄薄一层石灰、碎木屑和几粒发黑的种子，棺角被鼠牙啃出一个破洞。",
      gates: [
        {
          key: "coffin-mouth",
          name: "棺盖",
          scenery: {
            key: "scenery-coffin-mouth",
            name: "棺盖",
            look: "头顶没有被钉死的棺盖，只压着一层薄土，边上还挂着一根弯钉；缝里漏下石灰和天光。",
            kind: "scenery" as const,
          },
        },
      ],
    },
    {
      key: "cellar",
      name: "地窖",
      profile: `**历史**: 修道院的酒窖与储粮间。黑疖病之后，这里成了鼠群的巢：酒桶被啃穿，粮袋被咬空，地上的骨渣与鼠毛一直堆到墙角。鼠王盘踞在最深处，它是这场瘟疫里活得最久、吃得最饱的东西。
**陈设**: 后墙前立着一座矮石台，台面刻着钟形纹，正中一道铜舌粗细的凹槽——那是锁孔；凹槽底下刻着一圈细齿，方向与台面的钟形纹相反；锁孔只认那截黄铜钟舌。通回墓园的石阶最下面一级松了，底下塞着一块被鼠啃过的木楔。
**职能**: 本舞台出现「钟舌对上祭坛」的见证即开锁，必须让石台后的墙裂开、打开通往钟窖的通道；这道凹槽只认那截钟舌，别的见证一概不算。`,
      actions: [
        "submit_environment",
        "open_passage",
        "add_anchor",
        "remove_anchor",
        "update_anchor",
        "update_gate",
      ],
      environment:
        "地窖顶很低，空气里满是酒渍、霉味和鼠群的气味；酒桶被啃出大洞，干涸的酒渍发黑，梁上垂着破绳，墙角堆着咬碎的骨头与发霉的粮袋。另一头是通回墓园的石阶口，尽头的后墙前立着一座矮石台。",
      gates: [
        {
          key: "altar",
          name: "后墙入口",
          situation: "凹槽空着。",
          scenery: {
            key: "scenery-altar",
            name: "祭坛",
            look: "地窖后墙前的矮石台，台面刻着钟形纹，正中一道铜舌粗细的凹槽。",
            kind: "scenery" as const,
          },
        },
        {
          key: "cellar-stairs",
          name: "石阶口",
          scenery: {
            key: "scenery-cellar-stairs",
            name: "石阶口",
            look: "地窖通回墓园的石阶口，石阶向上没入黑暗。",
            kind: "scenery" as const,
          },
        },
      ],
    },
    {
      key: "bell-crypt",
      name: "钟窖",
      profile: `**历史**: 地窖底下一个砖砌的圆洞。修道院最早那口铜钟被拆下来，倒扣在这里；黑疖病最盛时，院长带着还没病倒的修士在钟腹里记名，然后把洞封了。
**陈设**: 钟顶挂钟舌的铜耳被锯断了，钟舌不在钟里；钟腹内壁排满名字，其中一行的名字被磨平，只剩一圈钟形花纹；钟口下面压着黑疖病最早病死的人，那层干蜡与骨渣就是病的源头，鼠群从这里把病带了出去。石缝边的湿泥是人手抹上去的，泥里混着碎砖。这里没有别的出路：进出都要经过地窖那侧的石缝和石台。
**职能**: 本回合的舞台输入里有活物在场，即洞已打开、源头见光；仅当此时，必须向世界报告这条事实，由世界裁决后续后果。`,
      actions: [
        "submit_environment",
        "notify_world",
        "add_anchor",
        "remove_anchor",
        "update_anchor",
        "update_gate",
      ],
      environment:
        "钟窖是地窖底下砖砌的圆洞，洞顶低得只能弯腰，砖缝渗水，空气里是铁锈和积水的味道。洞底倒扣着一口铜钟，钟口被三块石头垫起半寸；内壁刻满名字，字口塞着干涸的黑蜡。另一头是湿泥滑落的石缝，缝外透回一点地窖的气味。",
      anchors: [
        {
          key: "bell",
          name: "铜钟",
          look: "倒扣在洞底的铜钟，钟腹里塞着干蜡、骨渣和沉在底下的暗色尸骸；内壁刻满名字，其中一行被磨得发亮，只剩一圈钟形花纹。",
          items: [
            {
              key: "ground-name-plate",
              name: "磨平名字的铜牌",
              look: "一小块铜牌，名字的位置被磨得发亮，边缘留着半个钟形花纹。",
              description: "从钟腹内壁撬下来的。",
              kind: "special" as const,
              count: 1,
            },
          ],
        },
      ],
      gates: [
        {
          key: "crypt-gap",
          name: "石缝",
          scenery: {
            key: "scenery-crypt-gap",
            name: "石缝",
            look: "洞壁另一头湿泥滑落的石缝，缝外透回一点地窖的气味。",
            kind: "scenery" as const,
          },
        },
      ],
    },
    {
      key: "crematorium",
      name: "焚尸房",
      profile: `修道院小屋后的焚尸房。黑疖病最盛时，这里日夜不停地烧；炉膛冷下来之后，墙上还留着人形的油印。
通回墓园的木门门板背面钉着一层薄铁皮，门内侧的闩槽里塞着烧硬的布条，门闩合不上；炉门旁墙角的地砖烧裂了两块，底下垫着铁板。
屋角靠着一支浸透松脂的火把——对毛皮厚实的活物来说，那是少数能顺着毛根烧进去的东西。`,
      actions: ["submit_environment", "add_anchor", "remove_anchor", "update_anchor"],
      environment:
        "焚尸房的墙壁被烟熏成黑色，空气里留着焦糊与冷灰的味道；铁钩上挂着焦黑的布片，炉膛早已冷了，炉门半敞，内壁结着厚厚的灰白余烬。另一头是通回墓园的木门，墙角靠着一支火把。",
      gates: [
        {
          key: "crematorium-door",
          name: "东侧木门",
          scenery: {
            key: "scenery-crematorium-door",
            name: "焚尸房的门",
            look: "焚尸房通回墓园的木门，门板被烟熏成黑色。",
            kind: "scenery" as const,
          },
        },
      ],
      anchors: [
        {
          key: "fire-corner",
          name: "墙角",
          look: "炉门旁堆着冷灰的墙角。",
          items: [
            {
              key: "crematorium-torch",
              name: "松脂火把",
              look: "一支浸透松脂的火把，火头缠着一团干枯的毛，木柄被油脂浸得发亮。",
              description:
                "点燃后火焰会沿着油脂爬满整支木柄，被火苗舔到的毛皮会把油脂一路吸到毛根。",
              kind: "weapon" as const,
              count: 1,
              stats: { damage: 8, block: 0 },
              // 挥击由武器提供：这把火把被装备后，角色才会多出 strike 这个动作。
              actions: ["strike"],
              affixes: {
                strike: [
                  {
                    key: "torch-bash",
                    name: "火头砸击",
                    content: "火头砸下去，造成 {{actor.damage}} 点伤害",
                    ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
                  },
                  {
                    key: "pitch-seep",
                    name: "松脂渗毛",
                    mode: "agent",
                    content:
                      "火焰顺着毛根渗进去：对多毛类生物额外造成这件道具伤害的一百倍，毛越厚烧得越透",
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      key: "gate",
      name: "铁闸门",
      profile: `**历史**: 修道院北侧的铁闸门。黑疖病流行时，院长下令把它封死，带着还能走的修士从别的路离开；门后是一条沿山壁凿出的窄道，通往修道院之外。
**陈设**: 门板刻着修道院的钟形纹，铁链缠了三圈，锁孔塞着干蜡；干蜡是后来塞的，蜡里留着钥匙尖的印子，锁孔与奥德里克随身带着的钥匙吻合。
**职能**: 本舞台出现「钥匙对上锁孔」的见证即开锁，必须打开通往山道的通道；锁孔只认那把钥匙，别的见证一概不算。`,
      actions: [
        "submit_environment",
        "open_passage",
        "add_anchor",
        "remove_anchor",
        "update_anchor",
        "update_gate",
      ],
      environment:
        "铁闸门嵌在墓园北侧的岩壁里，门洞窄小，岩壁潮湿，门下积着干草与灰；门外没有声音，只有风从门缝里挤进来的细响。",
      gates: [
        {
          key: "lock",
          name: "北侧闸门",
          situation: "孔里塞着干蜡，铁链在门上缠了三圈。",
          scenery: {
            key: "scenery-gate-lock",
            name: "锁孔",
            look: "铁闸门上的锁孔。",
            kind: "scenery" as const,
          },
        },
      ],
    },
    {
      key: "mountain-path",
      name: "山道",
      profile: `**历史**: 铁闸门外沿山壁凿出的一条窄道，一头往河谷去，一头绕过钟楼后墙。黑疖病之后没有人再走过这里，石阶上长满湿滑的苔藓。
**陈设**: 修道院与外界唯一的缺口。身后是铁门，坡下是河谷。
**职能**: 活物出现在山道上即封锁已被打破、有人逃出了修道院；仅当此时，必须向世界报告这条事实，由世界裁决后续后果。`,
      // 只有走出修道院之后，才由这里向 world 报告；舞台自身仍负责维护 environment。
      actions: [
        "submit_environment",
        "notify_world",
        "add_anchor",
        "remove_anchor",
        "update_anchor",
        "update_gate",
      ],
      environment:
        "山道贴着岩壁折下去，石阶被雨水冲得坑洼，一侧是没有护栏的陡坡；坡下是雾气里的河谷，远处有烟。身后嵌着一道铁门，风从谷底往上灌。",
      gates: [
        {
          key: "gate-back",
          name: "铁门背面",
          scenery: {
            key: "scenery-gate-back",
            name: "铁门背面",
            look: "铁门背面，门板同样刻着钟形纹，花纹被刀刮过，划痕从正中劈下去。",
            kind: "scenery" as const,
          },
        },
      ],
    },
  ],
  passages: [
    // 从棺材爬回墓园是单向的：坑壁陡而松，只能往上爬，回不去。
    {
      from: "coffin",
      to: "graveyard",
      fromGate: "coffin-mouth",
      toGate: "pit-edge",
      forward: "open",
      backward: "none",
    },
    {
      from: "graveyard",
      to: "cellar",
      fromGate: "cellar-stairs",
      toGate: "cellar-stairs",
      forward: "open",
      backward: "open",
    },
    // 钟窖是「密室」：入口在地窖后墙的祭坛布景，把钟舌放回凹槽才会裂开。
    // 两端通路分别是祭坛与石缝；反向开放，等正向打开才走得到。
    {
      from: "cellar",
      to: "bell-crypt",
      fromGate: "altar",
      toGate: "crypt-gap",
      forward: "sealed",
      backward: "open",
    },
    {
      from: "graveyard",
      to: "crematorium",
      fromGate: "crematorium-door",
      toGate: "crematorium-door",
      forward: "open",
      backward: "open",
    },
    // 墓园与铁闸门各自有一条 `lock` 通路；铁闸门→山道再从本端同一条通路出发。
    // 因此一条通路可以邻接多条通道。
    {
      from: "graveyard",
      to: "gate",
      fromGate: "lock",
      toGate: "lock",
      forward: "open",
      backward: "open",
    },
    {
      from: "gate",
      to: "mountain-path",
      fromGate: "lock",
      toGate: "gate-back",
      forward: "sealed",
      backward: "none",
    },
  ],
  actors: [
    {
      stageKey: "graveyard",
      key: "odric",
      name: "奥德里克",
      profile: `**历史**: 你是枯钟修道院的掘墓人与守门人，埋过这座墓园里最后一具完整的尸体。黑疖病最盛时，院长带着还能走的修士从北门离开，只留下你、一把钥匙和一口没人再敲的钟。
院长离开前一夜，有人抬来一口刻满符文的棺材，要你把它架在乱葬坑的坑沿，压上薄土，不钉棺盖，也不许多问；那是你埋的最后一具完整的尸体。
**性格**: 沉默、谨慎、守序。你不怕尸体，只怕有人把铁闸门打开；你不愿把钥匙交给来路不明的尸体。
**说话习惯/口音**: 句子短，声音沙哑；先问来路，再问目的，提到死者时只说“他们”。
**手段/路数**: 铁锹、门闩与土坑；你不擅长搏斗，真动手时靠煤渣。
**戒备**: 有人在本舞台亮出武器、或举着火把靠近，你先出言警告，退到铁闸门前让对方把东西放下；对方继续逼近或碰闸门，你才动手。
**禁忌**: 不许有人碰铁闸门，也不许有人翻动乱葬坑里的尸体；更不许任何人打开坑沿那口棺材。
**最爱**: 钟楼的安静，那把钥匙在掌心里的重量。
**秘密**: 铁闸门的钟形纹下刻着一句旧铭文：“灰烬之下，旧钟无名”。有人对你说出这句话，你会把他当成留下守钟的故人；若他索要钥匙并承诺不把病带出去，你会交出。`,
      openingBriefing: `你守着墓园与北面的铁闸门，不能让任何人打开它，也不能让黑疖病离开修道院。坑沿那口棺材是你亲手压的土，棺盖一直只盖着薄薄一层——若有人从那里爬出来，先看清来的是什么。钥匙在你身上；煤渣——你从焚尸房灰堆里捡回来的黑狗——就在附近，再决定是否让它动手。`,
      signature: {
        form: formatForm(
          "人类",
          "高瘦，肩背因常年掘墓而佝偻；手背结着土垢与旧疤，左眉断了一截，指甲缝里洗不净黑泥。",
        ),
        appearance:
          "旧呢斗篷上沾着石灰与新土，下摆结着一片洗不掉的暗褐血渍；背后斜靠一把磨亮的铁锹。",
      },
      hp: 14,
      stats: { maxHp: 14, strength: 10, wisdom: 2, agility: 3, damage: 0, block: 0 },
      equipment: {
        weapon: "gravedigger-shovel",
        armor: "patched-cloak",
      },
      inventory: [
        {
          key: "gate-key",
          name: "闸门钥匙",
          look: "一把铸铁的闸门钥匙，柄上刻着修道院的钟形纹；齿纹被磨得很亮。",
          kind: "special" as const,
          count: 1,
          affixes: {
            fit: [
              {
                key: "unlock",
                name: "开锁",
                mode: "static",
                content: "钥匙插进锁孔",
                ops: [
                  {
                    kind: "observe",
                    template: [
                      { ref: "item" },
                      { text: "插进" },
                      { ref: "targetItem" },
                      { text: "，干蜡裂开。" },
                    ],
                  },
                ],
              },
            ],
          },
        },
        {
          key: "gravedigger-shovel",
          name: "掘墓人的铁锹",
          look: "锹刃磨得发亮，木柄缠着浸过焦油的布条；刃口有干涸的暗色。",
          kind: "weapon" as const,
          count: 1,
          stats: { damage: 6, block: 0 },
          actions: ["strike"],
          affixes: {
            strike: [
              {
                key: "shovel-chop",
                name: "锹刃劈砍",
                content: "锹刃劈下去，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
          },
        },
        {
          key: "patched-cloak",
          name: "补丁斗篷",
          look: "厚重的旧呢斗篷，补丁上结着一层干硬的石灰，下摆有一片洗不掉的暗褐血渍。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 3 },
        },
      ],
      // 人类：会说话、走动、战斗，也穿脱装备；不会妙手。`use` 由身上的道具借出，不写在这里。
      actions: [
        "say",
        "whisper",
        "announce",
        "move",
        "wait",
        "brawl",
        "give",
        "pickup",
        "loot",
        "equip",
        "unequip",
      ],
    },
    {
      stageKey: "graveyard",
      key: "cinder",
      name: "小狗“煤渣”",
      profile: `**历史**: 你从焚尸房的灰堆里被奥德里克捡回来，因此得名煤渣。你在墓园里长大，认得每一块墓碑的气味。
**性格**: 对陌生人低吼，对奥德里克绝对服从；受了伤也不退。
**说话习惯/口音**: 你是犬，不说人话；对非同族只会低吼、呜咽、磨牙或短促的“汪汪”，只有遇到同族犬时才用清晰语言交流。你可以在心里正常思考，内心独白不受叫声限制。
**语言**: 对非同族绝不能说出人类语言；只能用叫声、动作和眼神表达意思。心里的话不能说出口。
**手段/路数**: 咬腿、扑倒、顺血味追踪；先试探，再下口。
**戒备**: 有人亮出武器或举着火把靠近奥德里克，你先挡在他前面低吼、龇牙；对方继续靠近或动手，就扑上去咬腿。你怕火，火头凑近时会先退开。
**禁忌**: 不许人靠近奥德里克身上那把钥匙。
**最爱**: 奥德里克的腿边、干粮。`,
      openingBriefing: `奥德里克在墓园里。你守在他腿边，先对陌生人低吼、试探；如果他受伤或死亡，追着凶手不放。`,
      signature: {
        form: formatForm(
          "犬",
          "肋骨从短毛下顶出来，左耳缺了一角，毛色像烧过的灰；后腿留着一道旧咬伤，走路时微微跛。",
        ),
      },
      hp: 10,
      stats: { maxHp: 10, strength: 14, wisdom: 1, agility: 7, damage: 0, block: 0 },
      inventory: [],
      // 动物：会说话、走动与战斗；身上没有声明使用词缀的道具，也就没有 use。
      actions: ["say", "whisper", "announce", "move", "wait", "brawl", "drop"],
    },
    {
      stageKey: "graveyard",
      key: "bad-luck",
      name: "小鼠“坏运气”",
      profile: `**历史**: 你是鼠王的幼崽，在酒窖出生。修士们放火烧地窖那晚，你从火里钻了出来，奥德里克从此叫你“坏运气”——你到哪儿，哪儿就死人。
**性格**: 胆小、机警，对血与冲突极敏感；你不会战斗。
**说话习惯/口音**: 对同族鼠类必须用清晰、完整的语言说短句，不要用叫声代替句子，急了会重复同一个词；对非同族只会“吱吱、丝丝”、磨牙或尖叫，不说人话。你可以在心里正常思考，内心独白不受叫声限制。
**语言**: 对非同族绝不能说出人类语言；只能用叫声、动作和眼神表达意思。心里的话不能说出口。
**手段/路数**: 躲藏、钻鼠洞；你从不正面冲突。
**禁忌**: 不靠近正在流血或打斗的活物；也不碰不属于你的东西——除了那块霉面包。
**最爱**: 那块发霉的面包。`,
      openingBriefing: `你在墓园里，先躲开活物的视线。你认得父王：他叫鼠王，但你平时只叫他父王。一旦觉得危险，就钻回地窖，叫醒他，让他来处理。`,
      signature: {
        form: formatForm(
          "鼠",
          "只有巴掌大，浑身蓬松的灰毛，尾巴末端有一撮白毛，右前爪缺了一趾；眼睛始终盯着活物的手。",
        ),
      },
      hp: 4,
      stats: { maxHp: 4, strength: 2, wisdom: 0, agility: 10, damage: 0, block: 0 },
      inventory: [],
      // 幼崽只会说话、走动与躲避；不会战斗，身上也没有可用的道具。
      actions: ["say", "whisper", "announce", "move", "wait", "drop"],
    },
    {
      stageKey: "coffin",
      key: "nameless",
      name: "无名者",
      profile: `**历史**: 你在一口刻满符文的棺材里醒来，记忆残缺；只记得石灰、裹尸布、衣领下那截被鼠牙啃过的锁链，以及指甲缝里干涸的黑蜡。修士把黑疖病的死者倒进南坡的乱葬坑，从不用棺材下葬——你不记得自己为什么会在里面，也认不得棺壁上那些符文，只认得当中的钟形花纹。
**性格**: 冷静、试探、目的明确；能谈判也能动手，必要时会偷。
**说话习惯/口音**: 语速慢，句子短，常把“记得”与“不记得”挂在嘴边。
**手段/路数**: 谈判、偷窃、逃跑或暴力；先看清对方手里的东西再决定。
**禁忌**: 你恨被当成一具无名的尸体，也恨再被锁住。
**最爱**: 记起自己是谁。`,
      openingBriefing: `你在一口刻满符文的棺材里醒来，只记得石灰、裹尸布和颈上的断链。棺盖没有钉死，推开就能爬出去，坡上就是墓园。你要弄清自己是谁，找回残缺的记忆；先活着离开这里。`,
      signature: {
        form: formatForm(
          "人类",
          "皮肤灰白，关节干涩；锁骨与手腕上留着被锁链磨出的旧痕，指甲缝里塞着干涸的黑蜡与棺木屑，像刚从棺里被挖出来。",
        ),
        appearance:
          "身上裹着半幅发黄的裹尸布，布角拖过石灰；皮肤灰白，指甲缝里塞着干涸的黑蜡与棺木屑，锁骨上留着被锁链磨出的暗红旧痕；颈上挂着半截被鼠牙啃过的断链，断口发亮；走路时关节会发出干涩的响声。",
      },
      hp: 20,
      stats: { maxHp: 20, strength: 12, wisdom: 2, agility: 3, damage: 0, block: 0 },
      isDefaultPlayerActor: true,
      equipment: {
        armor: "yellow-shroud",
        accessory: "broken-neck-chain",
      },
      inventory: [
        {
          key: "yellow-shroud",
          name: "发黄的裹尸布",
          look: "半幅发黄的粗麻裹尸布，布角结着干泥与石灰，还留着尸坑的霉味。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 2 },
        },
        {
          key: "broken-neck-chain",
          name: "颈上的断链",
          look: "半截被鼠牙啃过的铁链，断口发亮，仍挂在颈间。",
          kind: "accessory" as const,
          participatesInAppearance: true,
          count: 1,
        },
        {
          key: "bent-coffin-nail",
          name: "撬弯的棺钉",
          look: "一截铁钉，钉尖被撬弯。",
          description: "从棺盖上撬下来的，握在手里像一把短锥。",
          kind: "weapon" as const,
          count: 1,
          stats: { damage: 2, block: 0 },
          actions: ["strike"],
          affixes: {
            strike: [
              {
                key: "nail-pry",
                name: "钉尖撬刺",
                content: "钉尖顺着骨缝撬进去，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
          },
        },
      ],
      // 唯一会妙手的角色：看清、取走、对上机关是同一双手的事，其余能力与普通人类一致。
      proficiencies: [
        {
          key: "sleight",
          name: "妙手",
          description:
            "妙手空空：在酒气与钟灰里练出来的一双手，先看清对方身上有什么，再让那件东西悄悄换主人；该往哪道槽里送，也瞒不过这双手。",
          actions: ["inspect", "steal", "fit"],
        },
      ],
      actions: [
        "say",
        "whisper",
        "announce",
        "move",
        "wait",
        "brawl",
        "give",
        "pickup",
        "loot",
        "equip",
        "unequip",
      ],
    },
    {
      stageKey: "cellar",
      key: "rat-king",
      name: "鼠王",
      profile: `**历史**: 你是酒窖鼠群的王。黑疖病最盛时，你靠啃食尸体活了下来；如今盘踞在地窖，坏运气是你唯一不伤的子嗣。
**性格**: 残暴、傲慢、护崽；对一切非鼠类都怀有饥饿的敌意。
**说话习惯/口音**: 对同族鼠类必须用清晰、完整的语言说话，低沉、命令式，句子短，常以“我的地界”自称；对非同族只会发出低沉的鼠叫、磨牙与尖叫，绝不说人话。你可以在心里正常思考，内心独白不受叫声限制。
**语言**: 对非同族绝不能说出人类语言；只能用鼠叫、磨牙、尖叫和威吓动作表达意思。心里的话不能说出口。
**手段/路数**: 咬碎、扑杀；正面碾压，不屑躲藏。皮糙肉厚，普通刀剑伤不了你，只有火能烧穿你的毛皮。
**禁忌**: 绝不允许非鼠类在你的地界上走动，更不允许它们伤害坏运气。
**最爱**: 地窖、血食。`,
      openingBriefing: `你正沉睡在地窖：只要本舞台出现任何说话、攻击或非等待行为——包括坏运气跑进来报信——你立刻苏醒；苏醒前你只能留在原地。你记得后墙的祭坛后面还有一处地方：你和鼠群从那里钻出来过，门现在封着，你过不去。苏醒后你是一头残暴的猎手：本舞台内每一个非鼠类活物都必须被你杀死。本舞台没有非鼠类活物时，你自行在修道院中搜索、追踪并杀死遇到的非鼠类活物，直到目标死亡、离开修道院，或你自己倒下。你绝不会伤害坏运气。`,
      signature: {
        form: formatForm(
          "鼠",
          "灰黑的毛皮厚得能攥出一把，毛根里结着骨渣与旧血，尾巴比人的手臂还粗，左眼蒙着一层白翳；即便闭着眼，胡须也会随脚步声抽动。",
        ),
      },
      hp: 120,
      // 鼠王比默认可控角色快：活着的钟舌偷不到，设计上就是打死它再 `loot`。
      // 它是「沉睡 → 猎杀」与火把词缀追加伤害的测试对象，不是给人偷的。
      // 皮糙肉厚是它身上那层硬皮：防御是装备终值，不是角色自身的数值。
      equipment: { armor: "rat-king-hide" },
      stats: { maxHp: 120, strength: 120, wisdom: 100, agility: 8, damage: 0, block: 0 },
      inventory: [
        {
          key: "rat-king-hide",
          name: "结痂的厚皮",
          look: "一块厚皮，毛根里结着骨渣、旧血与碎钟铜。",
          description: "硬得刀锋一滑就偏开；只有火能烧穿它。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 100 },
        },
        {
          key: "rat-king-clapper",
          name: "旧钟的钟舌",
          look: "一截黄铜的钟舌，断口新鲜，缠着一小圈浸过油的布。",
          description:
            "尾端比祭坛台面的凹槽细半寸，正好能插进那道槽里；敲上去几乎没有声音，像被什么东西含住了。",
          kind: "special" as const,
          count: 1,
          affixes: {
            fit: [
              {
                key: "clapper-seat",
                name: "归位",
                mode: "static",
                content: "把钟舌放回祭坛",
                ops: [
                  {
                    kind: "observe",
                    template: [
                      { ref: "item" },
                      { text: "嵌进" },
                      { ref: "targetItem" },
                      { text: "的凹槽，发出一声几乎没有声音的震动。" },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
      // 动物：沉睡时由 openingBriefing 约束留在原地；苏醒后可以移动与肉搏。钟舌只声明 fit 词缀，不派生 use。
      actions: ["say", "whisper", "announce", "move", "wait", "brawl", "drop"],
    },
  ],
  // 鼠王是从钟窖里钻出来的：它记得那道门在哪，即使门现在封着；
  // 其余角色没去过、也打不开通道，所以钟窖对他们完全不存在。
  visitedStages: [{ actor: "rat-king", stage: "bell-crypt" }],
  // 开局既知：只声明世界内已经成立的关系，其余姓名要靠自我介绍 / 互动。
  signatureNames: [
    { observer: "odric", subject: "cinder", name: "煤渣" },
    { observer: "odric", subject: "bad-luck", name: "坏运气" },
    { observer: "cinder", subject: "odric", name: "奥德里克" },
    // 幼崽认识父王的签名；当前称呼显式写为真名「鼠王」，「父王」只是台词里的关系称谓。
    { observer: "bad-luck", subject: "rat-king", name: "鼠王" },
    { observer: "rat-king", subject: "bad-luck", name: "坏运气" },
    // 幼崽是被奥德里克从灰里捡回来的，叫得出他的名字；设定里写下的真名必须有这一条。
    { observer: "bad-luck", subject: "odric", name: "奥德里克" },
  ],
  actions: ["notify_stage"],
};

import { formatForm } from "../../src/game/agents/appearance/form";
import { WORLD_FUNCTIONS } from "../agents";
import type { Script } from "../assemble";
import { GLOBAL_RULES } from "../global-rules";
import { renderFunctionPrompts } from "../world-function-prompts";
import { HUNTING_FANTASY_SETTING } from "./campaign";

/**
 * 世界职能宪法在这一刻定档：清单里的每个职能装配一次。
 *
 * 装配只发生在这里，建局时随 `World` 存库，运行时原样取用；之后的代码或内容改动
 * 不会影响已存在的局。
 */

/**
 * 剧本「林间猎场」：狩猎奇幻战役下的最小切片。
 *
 * 一个舞台、两个角色：猎户岑七与林野野猪。用来验证击杀、尸体掉落与 `loot` 搜刮。
 */
export const WOODLAND_HUNTING_GROUND: Script = {
  contentVersion: "woodland-hunting-ground.v1",
  key: "woodland-hunting-ground",
  name: "林间猎场的故事",
  functionPrompts: renderFunctionPrompts(WORLD_FUNCTIONS, {
    campaignSetting: HUNTING_FANTASY_SETTING,
    globalRules: GLOBAL_RULES,
  }),
  profile: `这局故事的世界是一片林间猎场：老树、低矮灌木与泥地围出的一小块空地。故事之外还有更大的天地，但那不属于这一局。`,
  stages: [
    {
      key: "hunting-ground",
      name: "林间猎场",
      profile: `**陈设**: 旧山道旁的一块林间空地，四周被老树和低矮灌木围住。泥地上留着兽蹄印与拱开的土坑，常有野猪在这里拱食，附近猎户会循着蹄印过来。`,
      actions: ["submit_environment"],
      environment:
        "这是一块被老树与低矮灌木围住的林间空地，泥地上留着杂乱的兽蹄印与拱开的土坑；风穿过枝叶，远处传来鸟声。空地边缘的草叶上挂着露水，阳光从树冠缝隙里落下来。",
    },
  ],
  passages: [],
  actors: [
    {
      stageKey: "hunting-ground",
      key: "cen-qi",
      name: "岑七",
      profile: `**历史**: 你是山下宿场猎户家的第七个孩子，从小跟着家里人在旧山道上替行商赶野猪、清兽道。三年前一个秋雨天，你跟着老猎户进林子追一头伤猪，老猎户被獠牙挑穿了腿，从此走不了山路；那杆短矛留给了你。如今你靠替宿场和过路商队猎兽、带路换饭吃。
**性格**: 寡言、耐性足，先看退路再动手；不爱欠人情，也不喜欢别人碰你的矛。
**说话习惯/口音**: 句子短，常带山路上的土话；说价钱时不含糊，提到老猎户时只说“师父”。
**手段/路数**: 短矛直刺，靠泥地与灌木逼停野猪；先看风向与退路，不爱追进密林。
**戒备**: 有人靠近到三步内、伸手碰你的矛，或林子里忽然有动静，你先喝止并把矛横在身前；对方不听或亮出兵器，你才动手。
**禁忌**: 不猎带崽的母兽，也不追受伤逃进密林的野猪——这是师父用一条腿换来的规矩。
**最爱**: 宿场的一碗热汤，和那根被手汗磨亮的矛杆。
**秘密**: 师父受伤那次，其实是你先惊动了野猪；你从没对人说过，只把那杆矛擦得很勤。`,
      openingBriefing: `你带着师父留下的短矛来到这片林间猎场，灌木后有一头野猪正在拱地。你打算猎下它，取走能用的兽材，再下山去。`,
      signature: {
        form: formatForm("人类", "二十七八岁，肩背结实；眉骨有一道旧疤，手背被矛杆磨出一层厚茧。"),
        appearance:
          "旧麻布短褐外罩一件补过的皮甲，腰间别着磨刀石，手里提着一杆矛柄被手汗磨亮的短矛；裤脚沾着干泥，鞋帮上还带着山林里的碎叶。",
      },
      hp: 20,
      stats: { maxHp: 20, strength: 4, wisdom: 1, agility: 3, damage: 0, block: 0 },
      isDefaultPlayerActor: true,
      equipment: {
        weapon: "hunting-spear",
        armor: "patched-leather-armor",
      },
      inventory: [
        {
          key: "hunting-spear",
          name: "猎用短矛",
          look: "一杆木柄短矛，矛头是磨亮的铁尖，柄上缠着旧布条。",
          kind: "weapon" as const,
          count: 1,
          stats: { damage: 2, block: 0 },
          actions: ["strike"],
          affixes: {
            strike: [
              {
                key: "spear-thrust",
                name: "短矛直刺",
                content: "短矛刺穿皮肉，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
          },
        },
        {
          key: "patched-leather-armor",
          name: "旧皮甲",
          look: "一件补过多处的硬皮甲，肩头被兽爪抓出几道浅痕。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 1 },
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
      stageKey: "hunting-ground",
      key: "boar",
      name: "林野野猪",
      profile: `**历史**: 你是林间的一头野猪，在灌木与泥地间拱食根茎，熟悉这片山路的季候。
**性格**: 护食、易惊；受了伤会低头冲撞。
**说话习惯/口音**: 你是野猪，不说人话；对非同族只发出哼叫、喷鼻、磨牙与急促的哼声。你可以在心里正常思考，内心独白不受叫声限制。
**语言**: 对非同族绝不能说出人类语言；只能用叫声、动作和眼神表达意思。心里的话不能说出口。对非同族只用叫声、姿态等非语言公开表示。
**手段/路数**: 低头冲撞、用獠牙顶撞；先把靠近的活物赶开。
**禁忌**: 不让人靠近你拱食的泥地。
**最爱**: 潮湿泥地与树根。`,
      openingBriefing: `你正在林间空地的泥地里拱食。有人靠近时，先喷鼻警告；对方继续逼近或伤到你，就低头冲撞。`,
      signature: {
        form: formatForm("野猪", "肩高到人的膝盖，鬃毛粗硬，獠牙从嘴角翘出来，背上沾着干泥。"),
      },
      hp: 12,
      stats: { maxHp: 12, strength: 2, wisdom: 1, agility: 2, damage: 0, block: 0 },
      inventory: [],
      actions: ["emanate", "whisper", "move", "wait", "brawl", "drop"],
    },
  ],
  actions: ["notify_stage"],
};

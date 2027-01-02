import {
  compactFunctionSpec,
  renderFunctionPrompts,
  type WorldFunctions,
  worldFunctionSpec,
} from "../seeds/world-function-prompts";
import { formatForm } from "../src/game/agents/appearance/form";
import type { World } from "../src/game/world-definition/types";

/**
 * 测试专用的小型世界；不随演示剧情变化。
 *
 * 能力清单和种子一样逐角色显式写出，便于断言“谁能做什么”。
 */
const TEST_WORLD_PREMISE = "这是一个用于验证服务层行为的封闭测试世界。";
const TEST_GLOBAL_RULES = "角色只能沿舞台连接移动；行动结果由服务层结算。";

const TEST_WORLD_FUNCTIONS: WorldFunctions = {
  affixes: worldFunctionSpec("affixes", {
    profile: "词缀后果用灰烬、旧蜡与铜锈的语汇。",
  }),
  recap: worldFunctionSpec("recap", {
    profile: "用克制的第三人称过去时讲述。",
  }),
  compact: compactFunctionSpec({
    owners: {
      actor: { profile: "压缩时保住原文的专名与称谓，并记住角色自己的叫法。" },
      stage: { profile: "压缩时保住原文的专名、地点与物件。" },
      world: { profile: "压缩时保住原文的专名与事件。" },
    },
  }),
  dialogueAudit: worldFunctionSpec("dialogueAudit", {
    profile: "这个测试世界允许克制的暴力；现代器物按出界处理。",
  }),
  statusEffectSettlement: worldFunctionSpec("statusEffectSettlement", {
    profile: "状态效果按规则文本判定去留。",
  }),
};

const TEST_WORLD_FUNCTION_PROMPTS = renderFunctionPrompts(TEST_WORLD_FUNCTIONS, {
  worldPremise: TEST_WORLD_PREMISE,
  globalRules: TEST_GLOBAL_RULES,
});

export const TEST_WORLD: World = {
  contentVersion: "test-world.v1",
  key: "test-world",
  name: "灰烬测试局",
  profile: "一个封闭的测试世界：故事在门廊与中殿之间展开，没有别的出口。",
  worldPremise: TEST_WORLD_PREMISE,
  globalRules: TEST_GLOBAL_RULES,
  functionPrompts: TEST_WORLD_FUNCTION_PROMPTS,
  stages: [
    {
      key: "gate",
      name: "灰烬门廊",
      profile: "修道院的入口，穹顶塌了一半，长明灯只剩冷灰。",
      actions: ["submit_environment", "notify_world", "update_zone"],
      environment: "风从破窗灌入，灰烬像雪一样落在石阶上。",
      gates: [
        {
          key: "latch",
          name: "门闩",
        },
      ],
      zones: [
        {
          key: "latch",
          name: "门闩",
          situation: "门板上被灰烬塞住的门闩。",
        },
      ],
    },
    {
      key: "nave",
      name: "断钟中殿",
      profile: "修道院的中殿，巨大的铜钟坠落在裂纹纵横的地面上。",
      actions: ["submit_environment", "notify_world", "update_zone"],
      environment: "烛泪凝成黑色硬壳，空气里混着铁锈与旧蜡的味道。",
      gates: [
        {
          key: "arch",
          name: "拱门",
        },
      ],
      zones: [
        {
          key: "arch",
          name: "拱门",
          situation: "门廊与中殿之间的拱门，门轴早已锈死。",
        },
      ],
    },
  ],
  passages: [
    {
      from: "gate",
      to: "nave",
      fromGate: "latch",
      toGate: "arch",
      forward: "open",
      backward: "open",
    },
  ],
  // 三个角色互相认识；名字门槛由专门用例覆盖。
  signatureNames: [
    { observer: "ember-keeper", subject: "lantern-monk", name: "提灯修士" },
    { observer: "ember-keeper", subject: "silent-scribe", name: "缄默抄经人" },
    { observer: "lantern-monk", subject: "ember-keeper", name: "守烬人" },
    { observer: "lantern-monk", subject: "silent-scribe", name: "缄默抄经人" },
    { observer: "silent-scribe", subject: "ember-keeper", name: "守烬人" },
    { observer: "silent-scribe", subject: "lantern-monk", name: "提灯修士" },
  ],
  actors: [
    {
      stageKey: "gate",
      key: "ember-keeper",
      name: "守烬人",
      profile: "一个把自己裹在旧羊毛斗篷里的拾荒者。",
      signature: {
        form: formatForm("人类", "瘦高，手背有旧烧伤，脸上覆着一层洗不净的灰。"),
        appearance: "斗篷边缘被烧焦，脸上覆着一层洗不净的灰。",
      },
      hp: 12,
      // 默认可控角色：测试世界恰好一个，建局时玩家端的绑定落到他身上。
      isDefaultPlayerActor: true,
      // 伤害由源属性换算；敏捷用于行动轮排序。
      // 格挡来自装备终值：斗篷的 2 点。
      stats: { maxHp: 12, strength: 6, wisdom: 2, agility: 4, damage: 0, block: 0 },
      equipment: { weapon: "cracked-blade", armor: "burnt-wool-cloak" },
      // 测试世界里的玩家角色额外拥有 loot 与「探囊」，用于验证取物的三条通道。
      proficiencies: [
        {
          key: "pickpocket",
          name: "探囊",
          description: "先看清，再取走：这两个动作在测试世界里成对出现。",
          actions: ["examine", "steal"],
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
      items: [
        {
          key: "cracked-blade",
          name: "裂齿短刃",
          look: "刃口崩了三处，握柄缠着发黑的布条。",
          kind: "weapon" as const,
          count: 1,
          stats: { damage: 3, block: 0 },
          // 裂齿短刃提供 strike：装备中才把挥击借给角色；use 不看槽位，穿着也能用。
          actions: ["strike"],
          affixes: {
            strike: [
              {
                key: "sawtooth",
                name: "裂齿",
                content: "崩口撕开皮肉，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
            use: [
              {
                key: "blade-thrust",
                name: "短刃刺击",
                content: "刃尖捅进去，造成 {{actor.damage}} 点伤害",
                ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
              },
            ],
          },
        },
        {
          key: "burnt-wool-cloak",
          name: "旧羊毛斗篷",
          look: "边角被烧焦，灰渍渗进纤维，披上能挡一点钝击。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 2 },
        },
      ],
    },
    {
      stageKey: "gate",
      key: "lantern-monk",
      name: "提灯修士",
      profile: "一个不肯摘下兜帽的修士。",
      signature: {
        form: formatForm("人类", "中等身量，右手虎口有一圈烫疤，指节被灯烟熏黄。"),
        appearance: "灰袍下摆浸着泥水，右手始终握着灯柄。",
      },
      hp: 10,
      // 力量 10；格挡来自穿戴的提灯。
      stats: { maxHp: 10, strength: 10, wisdom: 3, agility: 3, damage: 0, block: 0 },
      equipment: { armor: "lead-lantern" },
      actions: [
        "say",
        "whisper",
        "announce",
        "move",
        "wait",
        "brawl",
        "give",
        "pickup",
        "equip",
        "unequip",
        "drop_materials",
      ],
      items: [
        {
          key: "lead-lantern",
          name: "铅封提灯",
          look: "灯罩外缠着三道铅封。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 3 },
        },
      ],
    },
    {
      stageKey: "nave",
      key: "silent-scribe",
      name: "缄默抄经人",
      profile: "一个在断钟旁抄写无字经文的老人。",
      signature: {
        form: formatForm("人类", "枯瘦，指节沾满黑蜡，右膝因常年跪坐而变形。"),
        appearance: "指节沾满黑蜡，膝上摊着一卷空白经页。",
      },
      hp: 9,
      // 力量 8；格挡来自穿戴的经页。
      stats: { maxHp: 9, strength: 8, wisdom: 4, agility: 2, damage: 0, block: 0 },
      equipment: { armor: "blank-scripture" },
      actions: [
        "say",
        "whisper",
        "announce",
        "move",
        "wait",
        "brawl",
        "give",
        "pickup",
        "equip",
        "unequip",
      ],
      items: [
        {
          key: "blank-scripture",
          name: "无字经页",
          look: "纸面空白，边缘却密密写着被擦去的指印。",
          kind: "armor" as const,
          count: 1,
          stats: { block: 4 },
        },
      ],
    },
  ],
  actions: ["notify_stage"],
};

/**
 * 换默认可控角色：匹配的那一位标上，其余清掉（内容要求恰好一个）。
 */
export function worldWithDefaultPlayerActor(
  world: World,
  name: string,
  patch: (actor: World["actors"][number]) => World["actors"][number] = (actor) => actor,
): World {
  return {
    ...world,
    actors: world.actors.map((actor) =>
      actor.name === name
        ? { ...patch(actor), isDefaultPlayerActor: true }
        : { ...actor, isDefaultPlayerActor: false },
    ),
  };
}

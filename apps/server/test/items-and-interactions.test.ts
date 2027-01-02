import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorItems, actors, stageItems } from "../src/db/schema";
import { applyActorPlan } from "../src/game/actor-plan";
import { describeStageForActor } from "../src/game/agents/actor-turn/tools";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { getActorView } from "../src/game/client-view/actor";
import { getGameState } from "../src/game/game-state";
import { itemSeqOf, signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing/refs";
import { resolveStageItemBySeq, resolveStageSceneryBySeq } from "../src/game/lookup";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { moveActorToStage } from "../src/game/persistence/actors";
import { listCorpseTasks, markCorpseTaskFinished } from "../src/game/persistence/corpse-tasks";
import { listCorpseTasksOp } from "../src/game-ops/corpse-tasks";
import { declareDeaths } from "../src/game-ops/death-declare";
import { cancelJob } from "../src/game-ops/jobs";
import { submitPlayerAction } from "../src/game-ops/play";
import { readActorActions } from "../src/game-ops/view";
import { ChatError } from "../src/llm/errors";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall, type ToolDefinition } from "../src/llm/types";
import { buildActorTurnInput } from "./actor-turn-input";
import { createGameWithoutActorControls } from "./engine-game";
import { actorItemSeq, zoneItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { silentService } from "./silent-service";

class AffixDamageService implements ChatCompletionService {
  calls = 0;
  input = "";
  toolsJson = "";
  recordObservation = true;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.input = request.inputMessage;
    this.toolsJson = JSON.stringify(request.tools);
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function" as const,
        function: {
          name: "damage_target",
          arguments: JSON.stringify({
            affixName: "测试灼烧",
            targetActorKey: "lantern-monk",
            // 减防前 45 点：目标格挡 3，引擎结算后实际追加 42 点。
            damageAmount: 45,
            reason: "测试用词缀伤害",
          }),
        },
      },
    ];
    if (this.recordObservation) {
      toolCalls.push({
        id: randomUUID(),
        type: "function" as const,
        function: {
          name: "record_observation",
          arguments: JSON.stringify({
            affixName: "测试灼烧",
            targetActorKey: "lantern-monk",
            template: TORCH_OBSERVATION,
          }),
        },
      });
    }
    toolCalls.push({
      id: randomUUID(),
      type: "function" as const,
      function: { name: "submit_affix", arguments: "{}" },
    });
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

const TORCH_OBSERVATION = [{ ref: "target" as const }, { text: "身上留下灼痕，空气里浮着焦味。" }];

/** 只记录可见后果，不追加伤害：验证故事效果能独立于数值发生。 */
class AffixObservationService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return toolCallResult(request, [
      {
        name: "record_observation",
        args: {
          affixName: "测试灼烧",
          targetActorKey: "lantern-monk",
          template: TORCH_OBSERVATION,
        },
      },
      { name: "submit_affix", args: {} },
    ]);
  }
}

/** 观察按布景道具序号点名，渲染时仍写出布景名字。 */
class SceneryObservationAffixService implements ChatCompletionService {
  toolsJson = "";

  constructor(private readonly targetItemSeq: number) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.toolsJson = JSON.stringify(request.tools);
    return toolCallResult(request, [
      {
        name: "record_observation",
        args: {
          affixName: "测试灼烧",
          targetItemSeq: this.targetItemSeq,
          template: [{ ref: "targetItem" }, { text: "上出现一圈焦痕。" }],
        },
      },
      { name: "submit_affix", args: {} },
    ]);
  }
}

/** 旧显示名不能充当角色 key：调用必须被拒绝，词缀不得追加。 */
class DisplayNameAffixService implements ChatCompletionService {
  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    return toolCallResult(request, [
      {
        name: "damage_target",
        args: {
          affixName: "测试灼烧",
          targetActorKey: "提灯修士",
          damageAmount: 45,
          reason: "错误地用显示名点名",
        },
      },
      { name: "submit_affix", args: {} },
    ]);
  }
}

/** 在词缀判定期间把目标移出舞台：落账时必须按同舞台规则丢弃。 */
class MovingTargetAffixService implements ChatCompletionService {
  constructor(private readonly moveTarget: () => Promise<void>) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    await this.moveTarget();
    return toolCallResult(request, [
      {
        name: "damage_target",
        args: {
          affixName: "测试灼烧",
          targetActorKey: "lantern-monk",
          damageAmount: 45,
          reason: "目标刚离开舞台",
        },
      },
      { name: "submit_affix", args: {} },
    ]);
  }
}

/** 同词缀同目标后写覆盖前写；不同目标各自保留。 */
class ObservationOverwriteService implements ChatCompletionService {
  constructor(private readonly targetItemSeq: number) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const recordActor = (text: string) => ({
      name: "record_observation",
      args: { affixName: "测试灼烧", targetActorKey: "lantern-monk", template: [{ text }] },
    });
    return toolCallResult(request, [
      recordActor("皮肤上翻起一号焦痕。"),
      {
        name: "record_observation",
        args: {
          affixName: "测试灼烧",
          targetItemSeq: this.targetItemSeq,
          template: [{ ref: "targetItem" }, { text: "上留下一圈焦痕。" }],
        },
      },
      recordActor("皮肤上翻起三号焦痕。"),
      { name: "submit_affix", args: {} },
    ]);
  }
}

/** 会读记忆的外观/掉落 service：把收到的上下文留下来供断言。 */
class CapturingDeathService implements ChatCompletionService {
  seen = "";

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.seen += `${request.messages.map((message) => message.content).join("\n")}\n`;
    const tool = request.tools[0]?.function.name;
    return toolCallResult(request, [
      tool === "drop_materials"
        ? { name: "finish_actor_death", args: {} }
        : { name: "submit_appearance", args: { appearance: "被灼烧过的尸体，皮肤焦黑。" } },
    ]);
  }
}

function toolCallResult(
  request: Parameters<ChatCompletionService["complete"]>[0],
  calls: { name: string; args: Record<string, unknown> }[],
) {
  const toolCalls: ToolCall[] = calls.map((call) => ({
    id: randomUUID(),
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  }));
  return new ChatCompletionResult({
    request,
    aiMessage: { type: "ai", content: "", toolCalls },
    finishReason: "tool_calls",
    toolCalls,
  });
}

/** 只记录本回合装配了哪些工具，然后交一份空转计划。 */
class ToolCaptureService implements ChatCompletionService {
  tools: string[] = [];
  definitions: readonly ToolDefinition[] = [];

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.definitions = request.tools ?? [];
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: { name: "wait", arguments: "{}" },
      },
      {
        id: randomUUID(),
        type: "function",
        function: { name: "finish_actor_turn", arguments: "{}" },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

/** 每次请求都返回 provider 错误：模拟网络失败 / 超时。 */
class ErrorCompletionService implements ChatCompletionService {
  calls = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    return new ChatCompletionResult({
      request,
      error: new ChatError(request.label, "模拟网络失败", "connection"),
    });
  }
}

/** 直接抛异常：模拟缺少 API key 之类的配置/意外错误。 */
class ThrowingService implements ChatCompletionService {
  async complete(): Promise<ChatCompletionResult> {
    throw new Error("模拟缺少 API key");
  }
}

const SEALED_STAGE_NAME = "封印门";
const SEALED_KEY_NAME = "测试钥匙";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const ITEM_WORLD = {
  ...TEST_WORLD,
  // 这一组只验道具流转：没有通道，门闩就是普通区域，道具挂在它上面才是合法的。
  passages: [],
  // 窃取用例针对随身道具里那盏提灯：先把它从穿戴槽里取下来，穿戴中的东西本来就不该能被偷。
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "提灯修士" ? { ...actor, equipment: {} } : actor,
  ),
  stages: TEST_WORLD.stages.map((stage) => ({
    ...stage,
    gates: [],
    ...(stage.key === "gate"
      ? {
          zones: (stage.zones ?? []).map((zone) => ({
            ...zone,
            items: [
              {
                key: "test-torch",
                name: "测试火把",
                look: "测试用的舞台武器。",
                kind: "weapon" as const,
                count: 1,
                stats: { damage: 7, block: 1 },
                actions: ["strike"] as const,
                affixes: {
                  strike: [
                    {
                      key: "test-slash",
                      name: "测试劈砍",
                      content: "造成 {{actor.damage}} 点伤害",
                      ops: [
                        {
                          kind: "damage" as const,
                          plugin: "affix-actor-damage",
                          version: 1,
                          params: {},
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          })),
        }
      : {}),
  })),
};

const GATE_STAGE = TEST_WORLD.stages.find((stage) => stage.key === "gate");
const KEEPER_ACTOR = TEST_WORLD.actors.find((actor) => actor.name === "守烬人");
if (!GATE_STAGE || !KEEPER_ACTOR) {
  throw new Error("测试世界缺少灰烬门廊或守烬人");
}
const TEST_BLADE = KEEPER_ACTOR.items.find((item) => item.name === "裂齿短刃");
if (!TEST_BLADE) {
  throw new Error("测试世界缺少裂齿短刃");
}

/** 从统一 items 列表里取第一件 scenery；多条时测试按各自场景再筛选。 */
function sceneryOf<T extends { kind: string }>(items: readonly T[]): T | undefined {
  return items.find((item) => item.kind === "scenery");
}

/** 与守烬人的短刃字段近似、key 与名字不同的第二把武器。 */
const SECOND_BLADE = {
  key: "cracked-blade-copy",
  name: "裂齿副刃",
  look: "刃口崩了三处，握柄缠着发黑的布条。",
  kind: "weapon" as const,
  count: 1,
  stats: { damage: 3, block: 0 },
  actions: ["strike"] as const,
  affixes: {
    strike: (TEST_BLADE.affixes?.strike ?? []).map((affix) => ({
      ...affix,
      key: "sawtooth-copy",
      name: "副刃裂齿",
    })),
    use: (TEST_BLADE.affixes?.use ?? []).map((affix) => ({
      ...affix,
      key: "blade-thrust-copy",
      name: "副刃刺击",
    })),
  },
};

/** 只改一个角色的敏捷：行动轮拿它排序。 */
const withAgility = (world: World, name: string, agility: number): World => ({
  ...world,
  actors: world.actors.map((actor) =>
    actor.name === name ? { ...actor, stats: { ...actor.stats, agility } } : actor,
  ),
});

const SECOND_BLADE_WORLD = {
  ...ITEM_WORLD,
  actors: ITEM_WORLD.actors.map((actor) =>
    actor.name === "提灯修士" ? { ...actor, items: [...actor.items, SECOND_BLADE] } : actor,
  ),
};

/** 堆叠合并用例的消耗品与特殊道具。 */
const STACK_WORLD = {
  ...ITEM_WORLD,
  actors: ITEM_WORLD.actors.map((actor) => {
    if (actor.name === "守烬人") {
      return {
        ...actor,
        items: [
          ...actor.items,
          {
            key: "dried-herb",
            name: "干药草",
            look: "晒干的药草。",
            kind: "consumable" as const,
            count: 1,
          },
          {
            key: "spare-key",
            name: "备用钥匙",
            look: "一把没有齿纹的钥匙。",
            kind: "special" as const,
            count: 1,
          },
        ],
      };
    }
    if (actor.name === "提灯修士") {
      return {
        ...actor,
        items: [
          ...actor.items,
          {
            key: "dried-herb-copy",
            name: "修士的干药草",
            look: "修士原有的干药草。",
            kind: "consumable" as const,
            count: 2,
          },
        ],
      };
    }
    return actor;
  }),
  stages: ITEM_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          zones: (stage.zones ?? []).map((zone) =>
            zone.key === "latch"
              ? {
                  ...zone,
                  items: [
                    ...(zone.items ?? []),
                    {
                      key: "dried-herb-stage",
                      name: "舞台干药草",
                      look: "舞台上的一束干药草。",
                      kind: "consumable" as const,
                      count: 2,
                    },
                    {
                      key: "spare-key-stage",
                      name: "舞台备用钥匙",
                      look: "另一把备用钥匙。",
                      kind: "special" as const,
                      count: 1,
                    },
                  ],
                }
              : zone,
          ),
        }
      : stage,
  ),
};

const WEAPON_WORLD = {
  ...TEST_WORLD,
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "提灯修士"
      ? {
          ...actor,
          equipment: { armor: "lead-lantern" },
          // 目标只靠护甲格挡：把提灯的格挡设为 5，验证装备终值计入。
          items: actor.items.map((item) =>
            item.name === "铅封提灯" ? { ...item, stats: { ...item.stats, block: 5 } } : item,
          ),
        }
      : actor,
  ),
};

const AFFIX_WORLD = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          gates: (stage.gates ?? []).map((gate) =>
            gate.key === "latch"
              ? {
                  ...gate,
                  items: [
                    {
                      key: "test-latch-scenery",
                      name: "锁孔",
                      look: "门板中央的铜锁孔。",
                      kind: "scenery" as const,
                    },
                  ],
                }
              : gate,
          ),
        }
      : stage,
  ),
  actors: TEST_WORLD.actors.map((actor) =>
    actor.name === "守烬人"
      ? {
          ...actor,
          items: actor.items.map((item) =>
            item.name === "裂齿短刃"
              ? {
                  ...item,
                  affixes: {
                    ...item.affixes,
                    strike: [
                      ...(item.affixes?.strike ?? []),
                      {
                        key: "test-sear",
                        name: "测试灼烧",
                        mode: "agent" as const,
                        content: "命中后追加一次额外伤害：对目标造成灼烧。",
                      },
                    ],
                  },
                }
              : item,
          ),
        }
      : actor,
  ),
};

/** 武器与饰品都提供 strike，饰品还提供上限更高的 cleave；门边再站一位客人凑够三个目标。 */
const BONE_RING = {
  key: "bone-ring",
  name: "骨戒",
  look: "一枚磨白的骨戒，戒面刻着细密的齿纹。",
  kind: "accessory" as const,
  participatesInAppearance: true,
  count: 1,
  stats: { damage: 2, block: 0 },
  actions: ["strike", "cleave"] as const,
  maxTargets: 3,
  affixes: {
    strike: [
      {
        key: "ring-stab",
        name: "骨刺",
        content: "骨戒刺入，造成 {{actor.damage}} 点伤害",
        ops: [{ kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} }],
      },
    ],
    cleave: [
      {
        key: "ring-sweep",
        name: "骨扫",
        content: "骨戒扫过，造成 {{actor.damage}} 点伤害",
        ops: [{ kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} }],
      },
    ],
  },
};

const GATE_GUEST = {
  key: "gate-guest",
  stageKey: "gate",
  name: "门边客人",
  profile: "站在门边看热闹的人。",
  signature: { form: "人类:裹着灰布，站在门边。" },
  hp: 10,
  stats: { maxHp: 10, strength: 5, wisdom: 1, agility: 1, damage: 0, block: 0 },
  items: [],
  actions: ["wait"] as const,
};

const DUAL_GRANT_WORLD: World = {
  ...TEST_WORLD,
  actors: [
    ...TEST_WORLD.actors.map((actor) => {
      if (actor.name === "守烬人") {
        return {
          ...actor,
          equipment: { ...actor.equipment, accessory: "bone-ring" },
          items: [
            ...actor.items.map((item) =>
              item.key === "cracked-blade"
                ? {
                    ...item,
                    actions: ["strike", "cleave"] as const,
                    maxTargets: 2,
                    affixes: {
                      ...item.affixes,
                      cleave: [
                        {
                          key: "blade-sweep",
                          name: "刃扫",
                          content: "刀锋横过，造成 {{actor.damage}} 点伤害",
                          ops: [
                            {
                              kind: "damage" as const,
                              plugin: "affix-actor-damage",
                              version: 1,
                              params: {},
                            },
                          ],
                        },
                      ],
                    },
                  }
                : item,
            ),
            BONE_RING,
          ],
        };
      }
      if (actor.name === "缄默抄经人") {
        return { ...actor, stageKey: "gate" };
      }
      return actor;
    }),
    GATE_GUEST,
  ],
};

/** 基础伤害就能打死目标：词缀判定仍会发生，但落账必须是 no-op。 */
const AFFIX_DEADLY_WORLD = {
  ...AFFIX_WORLD,
  actors: AFFIX_WORLD.actors.map((actor) =>
    actor.name === "提灯修士" ? { ...actor, hp: 5 } : actor,
  ),
};

/** 出手者不认识目标：词缀反馈只能出现未命名展示，不能把目标真名写进出击者记忆。 */
const AFFIX_UNKNOWN_WORLD = {
  ...AFFIX_WORLD,
  signatureNames: TEST_WORLD.signatureNames?.filter(
    (identity) => !(identity.observer === "ember-keeper" && identity.subject === "lantern-monk"),
  ),
};

const ARMORED_MONK_WORLD = {
  ...ITEM_WORLD,
  actors: ITEM_WORLD.actors.map((actor) =>
    actor.name === "提灯修士" ? { ...actor, equipment: { armor: "lead-lantern" } } : actor,
  ),
};

const CORPSE_WORLD = {
  ...ARMORED_MONK_WORLD,
  actors: ARMORED_MONK_WORLD.actors.map((actor) =>
    actor.name === "提灯修士" ? { ...actor, hp: 0, status: "dead" as const } : actor,
  ),
};

const SEALED_WORLD: World = {
  ...TEST_WORLD,
  stages: [
    GATE_STAGE,
    {
      key: "sealed-gate",
      name: SEALED_STAGE_NAME,
      profile: "测试用大门。",
      actions: ["submit_environment"] as const,
      environment: "门板上刻着鼠牙。",
      gates: [
        {
          key: "keyhole",
          name: "锁孔",
          items: [
            {
              key: "sealed-keyhole-scenery",
              name: "锁孔",
              look: "门板中央的铜锁孔。",
              kind: "scenery" as const,
            },
          ],
        },
      ],
    },
  ],
  passages: [
    {
      from: "gate",
      to: "sealed-gate",
      fromGate: "latch",
      toGate: "keyhole",
      forward: "open" as const,
      backward: "open" as const,
    },
  ],
  signatureNames: [],
  actors: [
    {
      ...KEEPER_ACTOR,
      stageKey: "gate",
      equipment: {},
      items: [
        {
          key: "sealed-key",
          name: SEALED_KEY_NAME,
          look: "测试用钥匙。",
          kind: "accessory" as const,
          participatesInAppearance: false,
          affixes: {
            use: [
              {
                key: "unlock",
                name: "开锁",
                mode: "static" as const,
                content: "钥匙插进锁孔",
                ops: [
                  {
                    kind: "observe" as const,
                    template: [
                      { ref: "item" as const },
                      { text: "插进" },
                      { ref: "targetItem" as const },
                      { text: "的锁孔，干蜡裂开。" },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
};

/** 区域布景：scenery 与可拾取道具同在区域的 items 里，不作为拾取目标。 */
const ZONE_SCENERY_WORLD: World = {
  ...ITEM_WORLD,
  stages: ITEM_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          zones: (stage.zones ?? []).map((zone) =>
            zone.key === "latch"
              ? {
                  ...zone,
                  items: [
                    ...(zone.items ?? []),
                    {
                      key: "zone-latch-scenery",
                      name: "墙上的暗格",
                      look: "墙上一个被灰烬封住的暗格。",
                      kind: "scenery" as const,
                    },
                  ],
                }
              : zone,
          ),
        }
      : stage,
  ),
};

/** 同一张词缀判定里，区域布景和通路布景都可被 record_observation 指向。 */
const ZONE_SCENERY_AFFIX_WORLD: World = {
  ...AFFIX_WORLD,
  stages: AFFIX_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          zones: (stage.zones ?? []).map((zone) =>
            zone.key === "latch"
              ? {
                  ...zone,
                  items: [
                    ...(zone.items ?? []),
                    {
                      key: "zone-latch-scenery",
                      name: "墙上的暗格",
                      look: "墙上一个被灰烬封住的暗格。",
                      kind: "scenery" as const,
                    },
                  ],
                }
              : zone,
          ),
        }
      : stage,
  ),
};

/** 同一区域与同一通路各挂两件 scenery：容器按 items 数组承载任意多件。 */
const MULTI_SCENERY_WORLD: World = {
  ...ZONE_SCENERY_AFFIX_WORLD,
  stages: ZONE_SCENERY_AFFIX_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          zones: (stage.zones ?? []).map((zone) =>
            zone.key === "latch"
              ? {
                  ...zone,
                  items: [
                    ...(zone.items ?? []),
                    {
                      key: "zone-latch-scenery-2",
                      name: "第二层暗格",
                      look: "墙上暗格深处的另一道铜扣。",
                      kind: "scenery" as const,
                    },
                  ],
                }
              : zone,
          ),
          gates: (stage.gates ?? []).map((gate) =>
            gate.key === "latch"
              ? {
                  ...gate,
                  items: [
                    ...(gate.items ?? []),
                    {
                      key: "test-latch-scenery-2",
                      name: "副锁孔",
                      look: "门板上另一处更小的锁孔。",
                      kind: "scenery" as const,
                    },
                  ],
                }
              : gate,
          ),
        }
      : stage,
  ),
};

describe.skipIf(!testDatabaseUrl)("items and interactions", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("steals and always leaves a trace the target can feel", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "窃取测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const stolen = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "steal",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "提灯修士", "铅封提灯"),
    });
    expect(stolen.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.messages.at(-1)?.kind).toBe("steal");
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(keeper?.items.map((item) => item.name)).toContain("铅封提灯");
    expect(monk?.items.map((item) => item.name)).not.toContain("铅封提灯");

    // 窃取一定留痕：目标收到「你被窃取」，窃取者的反馈也写明被察觉。
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    expect(keeperMemory?.messages.some((message) => message.content.includes("察觉到了"))).toBe(
      true,
    );
    const monkMemory = memories.find((memory) => memory.name === "提灯修士");
    expect(monkMemory?.messages.some((message) => message.content.includes("你被窃取"))).toBe(true);
    // 观察范围仍只到目标：同舞台旁人拿不到这条。
    const observerMemory = memories.find((memory) => memory.name === "缄默抄经人");
    expect(observerMemory?.messages.some((message) => message.content.includes("取走了"))).toBe(
      false,
    );
  });

  it("steals regardless of agility, and nobody else hears about it", async () => {
    const equalWorld = withAgility(ITEM_WORLD, "提灯修士", 4);
    const equalGame = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "敏捷持平窃取测试局",
      world: equalWorld,
    });
    await takeActorControl(handle.db, equalGame.game.slug, "守烬人");
    const equal = await playerTurn(handle.db, equalGame.game.slug, "守烬人", {
      kind: "steal",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, equalGame.game.slug, "提灯修士", "铅封提灯"),
    });
    expect(equal.ok).toBe(true);
    const equalMemories = await getGameMemories(handle.db, equalGame.game.id);
    expect(
      equalMemories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.some((message) => message.content.includes("你被窃取")),
    ).toBe(true);
    expect(
      equalMemories
        .find((memory) => memory.name === "守烬人")
        ?.messages.some((message) => message.content.includes("察觉到了")),
    ).toBe(true);

    // 目标更敏也不例外：不再有「比你敏捷，你没能得手」这一档。
    const quickWorld = withAgility(ITEM_WORLD, "提灯修士", 9);
    const quickGame = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "敏捷压制窃取测试局",
      world: quickWorld,
    });
    await takeActorControl(handle.db, quickGame.game.slug, "守烬人");
    const quick = await playerTurn(handle.db, quickGame.game.slug, "守烬人", {
      kind: "steal",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, quickGame.game.slug, "提灯修士", "铅封提灯"),
    });
    expect(quick.ok).toBe(true);
    const quickState = await getGameState(handle.db, quickGame.game.slug);
    expect(
      quickState.world.stages
        .flatMap((stage) => stage.actors)
        .find((actor) => actor.name === "提灯修士")
        ?.items.map((item) => item.name),
    ).not.toContain("铅封提灯");
  });

  it("examines with a trace, and leaves the list to the examiner", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "查看随身道具测试局",
      world: ARMORED_MONK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const examined = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "examine",
      target: "提灯修士",
    });
    expect(examined.ok).toBe(true);
    expect(examined.plan?.actions[0]).toEqual({
      kind: "examine",
      targetSignatureSeq: expect.any(Number),
    });

    const state = await getGameState(handle.db, created.game.slug);
    // 查看是公开动作，但清单不进公共事件：只写「有人在看」。
    const message = state.messages.find((item) => item.kind === "examine");
    expect(message?.content).toBe("守烬人查看了提灯修士随身携带的东西。");
    expect(message?.content).not.toContain("铅封提灯");

    // 清单只出现在查看者自己的行动事实里，连同道具描述与穿戴标记。
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    const feedback = keeperMemory?.messages.map((item) => item.content).join("\n") ?? "";
    expect(feedback).toContain("你查看了提灯修士随身携带的东西");
    expect(feedback).toContain("铅封提灯");
    expect(feedback).toContain("已穿戴");

    // 查看一定留痕：目标收到「有人在查看你的道具」；别的舞台仍收不到。
    const monkMemory = memories.find((memory) => memory.name === "提灯修士");
    expect(monkMemory?.messages.some((item) => item.content.includes("有人在查看你的道具"))).toBe(
      true,
    );
    const otherStageMemory = memories.find((memory) => memory.name === "缄默抄经人");
    expect(otherStageMemory?.messages.some((item) => item.content.includes("查看"))).toBe(false);

    // 查看不搬东西：穿在身上的还在尸体…还在目标身上。
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.items.map((item) => item.name)).toContain("铅封提灯");
    expect(monk?.equipment.armor).toBe(monk?.items.find((item) => item.name === "铅封提灯")?.seq);
  });

  it("lets the target notice an examination even when agility is higher", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "查看被察觉测试局",
      world: withAgility(ARMORED_MONK_WORLD, "提灯修士", 1),
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const examined = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "examine",
      target: "提灯修士",
    });
    expect(examined.ok).toBe(true);

    const memories = await getGameMemories(handle.db, created.game.id);
    expect(
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.some((item) => item.content.includes("有人在查看你的道具")),
    ).toBe(true);
    expect(
      memories
        .find((memory) => memory.name === "守烬人")
        ?.messages.some((item) => item.content.includes("察觉到了")),
    ).toBe(true);
  });

  it("examines a corpse's own items only", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "查看尸体测试局",
      world: CORPSE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const examined = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "examine",
      target: "提灯修士",
    });
    expect(examined.ok).toBe(true);

    const memories = await getGameMemories(handle.db, created.game.id);
    const feedback =
      memories
        .find((memory) => memory.name === "守烬人")
        ?.messages.map((item) => item.content)
        .join("\n") ?? "";
    expect(feedback).toContain("你查看了提灯修士随身携带的东西");
    expect(feedback).toContain("铅封提灯");
    expect(feedback).not.toContain("掉落道具");
  });

  it("keeps living actors' own items out of the current environment", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "活人随身道具观察测试局",
      world: STACK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = gate?.actors.find((actor) => actor.name === "守烬人");
    if (!gate || !keeper) {
      throw new Error("缺少灰烬门廊夹具");
    }

    const input = buildActorTurnInput(state, { actor: keeper, stage: gate });
    expect(input).not.toContain("修士的干药草");
    expect(input).not.toContain("掉落道具：");
    const others = gate.actors.filter((actor) => actor.id !== keeper.id);
    const look = describeStageForActor(
      state,
      { actor: keeper, stage: gate },
      { actorSeqs: others.map((actor) => signatureSeqOf(actor.signature.seq)), itemSeqs: [] },
    );
    expect(look).not.toContain("修士的干药草");
    expect(look).not.toContain("掉落道具：");
    // 舞台有可见角色时，越界的序号直接拒绝。
    expect(() =>
      describeStageForActor(
        state,
        { actor: keeper, stage: gate },
        { actorSeqs: [signatureSeqOf(999)], itemSeqs: [] },
      ),
    ).toThrow("不在当前舞台可见角色里");
  });

  it("死亡宣布把全部道具转入掉落道具，复活对账时全部并回随身道具里", async () => {
    const world = {
      ...ITEM_WORLD,
      actors: ITEM_WORLD.actors.map((actor) =>
        actor.name === "提灯修士"
          ? {
              ...actor,
              hp: 0,
              status: "dead" as const,
              equipment: { armor: "lead-lantern" },
              items: [
                ...actor.items,
                {
                  key: "ash-token",
                  name: "灰烬符牌",
                  look: "一块被烟熏黑的铜牌。",
                  kind: "special" as const,
                  count: 1,
                },
                {
                  key: "field-ration",
                  name: "半块干粮",
                  look: "硬得能砸开瓶口。",
                  kind: "consumable" as const,
                  count: 1,
                },
                {
                  key: "ash-bone",
                  name: "灰烬骨片",
                  look: "碎得只剩边角。",
                  kind: "material" as const,
                  count: 1,
                },
                {
                  key: "spare-cloak",
                  name: "备用斗篷",
                  look: "另一件旧斗篷。",
                  kind: "armor" as const,
                  count: 1,
                  stats: { block: 1 },
                },
              ],
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "死亡转移与复活对账测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await declareDeaths(handle.db, created.game.slug, { openTasks: false });

    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const dead = gate?.actors.find((actor) => actor.name === "提灯修士");
    const keeper = gate?.actors.find((actor) => actor.name === "守烬人");
    if (!gate || !dead || !keeper) {
      throw new Error("缺少灰烬门廊夹具");
    }
    expect(dead.items).toEqual([]);
    expect(dead.droppedItems.map((item) => item.name).sort()).toEqual([
      "半块干粮",
      "备用斗篷",
      "灰烬符牌",
      "灰烬骨片",
      "铅封提灯",
    ]);
    expect(dead.equipment.armor).toBe(
      dead.droppedItems.find((item) => item.name === "铅封提灯")?.seq,
    );

    // 环境段列掉落道具索引（名字、序号与数量），明细由 look_stage 展开。
    const observation = buildActorTurnInput(state, { actor: keeper, stage: gate });
    expect(observation).toMatch(/提灯修士.*（已死亡）/);
    expect(observation).toContain("掉落道具：");
    expect(observation).toMatch(/灰烬符牌（道具序号 \d+，特殊道具，count 1）/);
    expect(observation).toContain("半块干粮");
    expect(observation).toContain("备用斗篷");
    expect(observation).toMatch(/灰烬骨片（道具序号 \d+，材料，count 1）/);
    expect(observation).not.toContain("外观：一块被烟熏黑的铜牌。");
    const look = describeStageForActor(
      state,
      { actor: keeper, stage: gate },
      { actorSeqs: [signatureSeqOf(dead.signature.seq)], itemSeqs: [] },
    );
    expect(look).toContain("掉落道具：");
    expect(look).toContain("灰烬符牌");
    expect(look).toContain("备用斗篷");
    expect(look).toContain("外观：一块被烟熏黑的铜牌。");

    // 查看尸体仍可指向，但随身道具已空，不再重复掉落道具。
    const examined = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "examine",
      target: "提灯修士",
    });
    expect(examined.ok).toBe(true);
    const memories = await getGameMemories(handle.db, created.game.id);
    const feedback =
      memories
        .find((memory) => memory.name === "守烬人")
        ?.messages.map((item) => item.content)
        .join("\n") ?? "";
    expect(feedback).toContain("你查看了提灯修士随身携带的东西");
    expect(feedback).not.toContain("铅封提灯");
    expect(feedback).not.toContain("备用斗篷");
    expect(feedback).not.toContain("掉落道具");

    // 隐匿的尸体连同掉落道具都不进旁人名单。
    const monkId = dead.id;
    await handle.db.update(actors).set({ concealed: true }).where(eq(actors.id, monkId));
    const hidden = await getGameState(handle.db, created.game.slug);
    const hiddenGate = hidden.world.stages.find((stage) => stage.id === gate.id);
    const hiddenKeeper = hiddenGate?.actors.find((actor) => actor.id === keeper.id);
    if (!hiddenGate || !hiddenKeeper) {
      throw new Error("缺少灰烬门廊夹具");
    }
    const concealedObservation = buildActorTurnInput(hidden, {
      actor: hiddenKeeper,
      stage: hiddenGate,
    });
    expect(concealedObservation).not.toContain("提灯修士");
    expect(concealedObservation).not.toContain("灰烬符牌");

    // 复活对账把掉落道具里的全部道具并回随身道具里，掉落道具清空。
    await handle.db.update(actors).set({ hp: 5, concealed: false }).where(eq(actors.id, monkId));
    await declareDeaths(handle.db, created.game.slug, { openTasks: false });
    const revived = (await getGameState(handle.db, created.game.slug)).world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(revived?.hp).toBe(5);
    expect(revived?.conditions).toBeNull();
    expect(revived?.droppedItems).toEqual([]);
    expect(revived?.items.map((item) => item.name).sort()).toEqual([
      "半块干粮",
      "备用斗篷",
      "灰烬符牌",
      "灰烬骨片",
      "铅封提灯",
    ]);
    expect(revived?.equipment.armor).toBe(
      revived?.items.find((item) => item.name === "铅封提灯")?.seq,
    );
  });

  it("rejects examining yourself and actors without the action", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "查看限制测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "examine", target: "守烬人" }),
    ).rejects.toThrow("目标不能是自己");

    // 查看是内容声明的能力：没声明的角色连工具都没有，硬提交也要被拒。
    await takeActorControl(handle.db, created.game.slug, "提灯修士");
    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", { kind: "examine", target: "守烬人" }),
    ).rejects.toThrow("不能使用动作: examine");
  });

  it("refuses to take a worn item from a living actor", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "活人窃取测试局",
      world: ARMORED_MONK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "steal",
        target: "提灯修士",
        item: await actorItemSeq(handle.db, created.game.slug, "提灯修士", "铅封提灯"),
      }),
    ).rejects.toThrow("拿不走已装备的道具");
  });

  it("loot 搬空尸体全部道具，清掉穿戴引用并记下外观受害者", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体整批搜刮测试局",
      world: CORPSE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await declareDeaths(handle.db, created.game.slug, { openTasks: false });
    const before = await getGameState(handle.db, created.game.slug);
    const corpseBefore = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!corpseBefore) {
      throw new Error("缺少提灯修士");
    }
    const wornSeq = corpseBefore.equipment.armor;
    expect(wornSeq).toBeDefined();

    const looted = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "loot",
      target: "提灯修士",
    });
    expect(looted.ok).toBe(true);
    expect(looted.plan?.actions[0]).toEqual({
      kind: "loot",
      targetSignatureSeq: expect.any(Number),
    });
    expect(looted.appearanceVictims).toEqual([corpseBefore.id]);

    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const keeper = actors.find((actor) => actor.name === "守烬人");
    const corpse = actors.find((actor) => actor.name === "提灯修士");
    expect(keeper?.items.map((item) => item.name)).toContain("铅封提灯");
    expect(corpse?.items).toEqual([]);
    expect(corpse?.droppedItems).toEqual([]);
    expect(corpse?.equipment).toEqual({});
    const lootMessage = state.messages.find((message) => message.kind === "loot");
    expect(lootMessage?.content).toContain("搜走了");
    expect(lootMessage?.content).toContain("铅封提灯");
  });

  it("待收尾的尸体拒绝搜刮；被拒回合顺手补入队，收尾完成后才能搬空", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "待收尾尸体拒绝搜刮测试局",
      world: CORPSE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await declareDeaths(handle.db, created.game.slug);
    const tasks = await listCorpseTasks(handle.db, created.game.id, { includeFinished: false });
    expect(tasks.map((task) => task.actorName)).toEqual(["提灯修士"]);
    // 模拟入队失败：任务在，但还没有收尾作业。
    const before = await listCorpseTasksOp(handle.db, created.game.slug);
    expect(before.corpseTasks[0]).toMatchObject({ status: "pending", latestJob: null });

    await expect(
      submitPlayerAction(
        handle.db,
        created.game.slug,
        "守烬人",
        { actions: [{ kind: "loot", target: "提灯修士" }] },
        { service: silentService, inferenceService: silentService },
      ),
    ).rejects.toThrow("尸体收尾还没完成");

    // 被拒回合的收尾段把它重新入队，控制面能看到最近一条作业。
    const afterReject = await listCorpseTasksOp(handle.db, created.game.slug);
    const latestJob = afterReject.corpseTasks[0]?.latestJob;
    expect(latestJob).toMatchObject({ status: "pending", error: null });
    if (latestJob === null || latestJob === undefined) {
      throw new Error("没有补入队的收尾作业");
    }
    await cancelJob(handle.db, created.game.slug, latestJob.jobId);

    const task = tasks[0];
    if (!task) {
      throw new Error("缺少尸体收尾任务");
    }
    await markCorpseTaskFinished(handle.db, task.id, { error: null });
    const looted = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "loot",
      target: "提灯修士",
    });
    expect(looted.ok).toBe(true);
  });

  it("keeps steal and loot apart by target: corpses are not stealable", async () => {
    const corpseGame = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "尸体不可偷测试局",
      world: CORPSE_WORLD,
    });
    await takeActorControl(handle.db, corpseGame.game.slug, "守烬人");
    await expect(
      playerTurn(handle.db, corpseGame.game.slug, "守烬人", {
        kind: "steal",
        target: "提灯修士",
        item: await actorItemSeq(handle.db, corpseGame.game.slug, "提灯修士", "铅封提灯"),
      }),
    ).rejects.toThrow("已经死了，不能窃取");

    const livingGame = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "活人不可搜刮测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, livingGame.game.slug, "守烬人");
    await expect(
      playerTurn(handle.db, livingGame.game.slug, "守烬人", {
        kind: "loot",
        target: "提灯修士",
      }),
    ).rejects.toThrow("还活着，搜刮只对尸体");
  });

  it("rejects steal for an actor whose actions do not include it", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "权限测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "提灯修士");

    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", {
        kind: "steal",
        target: "守烬人",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
      }),
    ).rejects.toThrow("不能使用动作: steal");
  });

  it("穿戴中的道具也可以 use", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "使用穿戴中道具测试局",
      world: WEAPON_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 穿着不影响 use：裂齿短刃在武器槽里，同时借出 strike 与 use。
    const used = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "use",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
      target: "提灯修士",
    });
    expect(used.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(6);
    expect(state.messages.at(-1)?.kind).toBe("use");
  });

  it("卸下武器后可以走 use", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "使用卸下武器测试局",
      world: WEAPON_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "unequip", slot: ["weapon"] });
    // 换装是编辑：这一身交出去之后，这个角色才轮到下一件事。
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "wait" });

    const used = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "use",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
      target: "提灯修士",
    });
    expect(used.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 同一个伤害公式：6 + 3（武器）- 5（提灯格挡）= 4。
    expect(monk?.hp).toBe(6);
    expect(state.messages.at(-1)?.kind).toBe("use");
  });

  it("routes affixed damage through LLM and applies the computed damage", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀伤害测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixDamageService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);
    expect(service.calls).toBe(1);
    expect(service.input).toContain("[测试灼烧]命中后追加一次额外伤害");
    expect(service.input).toContain("对目标造成灼烧");
    expect(service.input).toContain("形态：人类:中等身量，右手虎口有一圈烫疤，指节被灯烟熏黄。");
    expect(service.input).toContain("外观：灰袍下摆浸着泥水，右手始终握着灯柄。");
    // 仲裁 agent 是控制面读者：目标用稳定角色 key 点名，显示名只用于展示与文本守卫。
    expect(service.input).toContain("- 提灯修士｜角色 key：lantern-monk｜");
    expect(service.input).toContain("- lantern-monk：提灯修士");
    expect(service.toolsJson).toContain('"targetActorKey"');
    expect(service.toolsJson).toContain('"lantern-monk"');
    expect(service.toolsJson).toContain('"targetItemSeq"');
    expect(service.toolsJson).not.toContain('"提灯修士"');
    expect(service.input).toContain("锁孔");
    // 属性在 agent 文本里一律用中文名，字段名只在工具契约里出现。
    // 持有者只带源属性：伤害与格挡由静态结算现算，不写在角色身上。
    expect(service.input).toContain("力量 6");
    // 目标格挡取装备终值：提灯修士穿着铅封提灯。
    expect(service.input).toContain("格挡：3");
    expect(service.input).not.toContain("damage ");
    // 静态结算的真实结果作为 agent 输入：6 点全部落到目标身上，未致死。
    expect(service.input).toContain("静态实际造成伤害：6，HP 归零：否（减防前 9，减防后 6）");

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(0);
    // 静态命中、词缀追加、观察各成一条；观察排在最后。
    const contents = state.messages
      .filter((message) => message.kind === "strike")
      .map((message) => message.content);
    expect(contents.some((content) => content.includes("造成6点伤害"))).toBe(true);
    // 追加单独成句，不冒充实算端的伤害。
    expect(contents.some((content) => content.includes("词缀追加42点伤害"))).toBe(true);

    // 出手者的长期记忆里也要看得到这条追加。
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const keeperMemory = memories.find(
      (memory) => memory.ownerType === "actor" && memory.ownerId === keeper?.id,
    );
    expect(
      keeperMemory?.messages.some((message) => message.content.includes("词缀追加42点伤害")),
    ).toBe(true);
  });

  it("rejects display names as affix target handles", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀显示名拒绝测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service: new DisplayNameAffixService(), inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 只结算静态的 6 点；用显示名点名的词缀追加没有落账。
    expect(monk?.hp).toBe(4);
    const strikeMessages = state.messages
      .filter((message) => message.kind === "strike")
      .map((message) => message.content);
    expect(strikeMessages.some((content) => content.includes("词缀追加"))).toBe(false);
  });

  it("drops affix damage when the target left the stage during evaluation", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀目标离场测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const monk = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const otherStage = before.world.stages.find(
      (stage) => !stage.actors.some((actor) => actor.id === monk?.id),
    );
    if (!monk || !otherStage) {
      throw new Error("测试世界缺少可移动的目标或另一舞台");
    }

    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      {
        service: new MovingTargetAffixService(async () => {
          await moveActorToStage(handle.db, monk.id, otherStage.id, new Date());
        }),
        inferenceService: silentService,
      },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const moved = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === monk.id);
    expect(moved?.hp).toBe(4);
    const strikeMessages = state.messages
      .filter((message) => message.kind === "strike")
      .map((message) => message.content);
    expect(strikeMessages.some((content) => content.includes("词缀追加"))).toBe(false);
  });

  it("keeps an unknown target's real name out of the striker's affix feedback", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀未知目标名字测试局",
      world: AFFIX_UNKNOWN_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixDamageService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find(
      (memory) => memory.ownerType === "actor" && memory.ownerId === keeper?.id,
    );
    const contents = keeperMemory?.messages.map((message) => message.content) ?? [];

    // 追加照常写进出手者记忆，但目标只能以它自己的引用出现。
    expect(contents.some((content) => content.includes("词缀追加42点伤害"))).toBe(true);
    expect(contents.some((content) => content.includes("未命名者"))).toBe(true);
    expect(contents.some((content) => content.includes("提灯修士"))).toBe(false);
  });

  it("broadcasts the affix's visible consequence to the stage with names isolated", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀后果记忆测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixObservationService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === monk?.id),
    );
    const memories = await getGameMemories(handle.db, created.game.id);
    const monkMemory = memories.find(
      (memory) => memory.ownerType === "actor" && memory.ownerId === monk?.id,
    );
    const stageMemory = memories.find(
      (memory) => memory.ownerType === "stage" && memory.ownerId === stage?.id,
    );

    // 目标收到第二人称观察；stage memory 是上帝视角，带真名。
    expect(monkMemory?.messages.some((message) => message.content.includes("你身上留下灼痕"))).toBe(
      true,
    );
    expect(
      stageMemory?.messages.some((message) => message.content.includes("提灯修士身上留下灼痕")),
    ).toBe(true);
    // 只有后果、没有追加伤害：静态的 6 点照常成立。
    expect(monk?.hp).toBe(4);
  });

  it("renders scenery observations by name when the model targets a scenery item seq", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀布景观察测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const scenerySeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "latch")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (scenerySeq === undefined) {
      throw new Error("缺少布景道具");
    }

    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service: new SceneryObservationAffixService(scenerySeq), inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const observation = state.messages
      .filter((message) => message.kind === "strike")
      .find((message) => message.content.includes("上出现一圈焦痕"));
    expect(observation?.content).toContain("锁孔上出现一圈焦痕");
    expect(observation?.content).not.toContain(String(scenerySeq));
  });

  it("exposes zone scenery to the affix agent's observation targets", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀区域布景观察测试局",
      world: ZONE_SCENERY_AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const scenerySeq = created.world.stages
      .find((stage) => stage.key === "gate")
      ?.zones.find((zone) => zone.key === "latch")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (scenerySeq === undefined) {
      throw new Error("缺少区域布景道具");
    }

    const service = new SceneryObservationAffixService(scenerySeq);
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);
    const tools = JSON.parse(service.toolsJson) as {
      function: {
        name: string;
        parameters: { properties?: { targetItemSeq?: { enum?: number[] } } };
      };
    }[];
    const observationTool = tools.find((tool) => tool.function.name === "record_observation");
    expect(observationTool?.function.parameters.properties?.targetItemSeq?.enum).toContain(
      scenerySeq,
    );
    const state = await getGameState(handle.db, created.game.slug);
    const observation = state.messages
      .filter((message) => message.kind === "strike")
      .find((message) => message.content.includes("出现一圈焦痕"));
    expect(observation?.content).toContain("墙上的暗格");
  });

  it("overwrites the same affix-and-target observation and keeps different targets", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀观察覆盖测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const scenerySeq = created.world.stages
      .flatMap((stage) => stage.gates)
      .find((gate) => gate.key === "latch")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (scenerySeq === undefined) {
      throw new Error("缺少布景道具");
    }

    const service = new ObservationOverwriteService(scenerySeq);
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === monk?.id),
    );
    const memories = await getGameMemories(handle.db, created.game.id);
    const stageMemory = memories.find(
      (memory) => memory.ownerType === "stage" && memory.ownerId === stage?.id,
    );
    const recorded = stageMemory?.messages.filter((message) => message.content.includes("焦痕"));
    expect(recorded).toHaveLength(2);
    expect(recorded?.some((message) => message.content.includes("三号焦痕"))).toBe(true);
    expect(recorded?.some((message) => message.content.includes("一号焦痕"))).toBe(false);
    expect(recorded?.some((message) => message.content.includes("锁孔上留下一圈焦痕"))).toBe(true);
  });

  it("keeps inference output out of the death appearance's memory", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀后果外观测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const deathService = new CapturingDeathService();
    // 击杀走服务层：死亡登记与收尾挂在回合之后，词缀仍用攻击方自己的服务。
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service: new AffixDamageService(), inferenceService: deathService },
    );
    expect(strikeResult.ok).toBe(true);

    // 模板引用按收件人渲染，占位语法不进入记忆。
    expect(deathService.seen).not.toContain("{target}");
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.appearance.text).toBe("被灼烧过的尸体，皮肤焦黑。");
  });

  it("skips affix damage but still records the observation when the target already died", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀致死测试局",
      world: AFFIX_DEADLY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixDamageService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);
    // 判定照常发生（LLM 仍可能改打别人），只是目标已经倒下，落账跳过。
    expect(service.calls).toBe(1);
    // 6 点伤害只扣掉剩余的 5 点；静态结果如实报告“实际 5 点、已归零”。
    expect(service.input).toContain("静态实际造成伤害：5，HP 归零：是（减防前 9，减防后 6）");

    const state = await getGameState(handle.db, created.game.slug);
    const strikeMessages = state.messages
      .filter((message) => message.kind === "strike")
      .map((message) => message.content);
    // 目标已倒下：追加伤害跳过，但可见观察仍然成立。
    expect(strikeMessages).toHaveLength(2);
    expect(strikeMessages[0]).toContain("造成6点伤害");
    expect(strikeMessages[1]).toContain("身上留下灼痕");
    expect(strikeMessages.some((content) => content.includes("词缀追加"))).toBe(false);
  });

  it("keeps the computed damage when the affix LLM request fails", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀请求失败测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new ErrorCompletionService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);
    // 到达 agent 迭代次数上限后放弃追加，不重试到回合外。
    expect(service.calls).toBe(3);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 只结算计算端的 6 点，词缀的 42 点没有发生。
    expect(monk?.hp).toBe(4);
    const strikeMessages = state.messages
      .filter((message) => message.kind === "strike")
      .map((message) => message.content);
    expect(strikeMessages.at(-1)).toContain("造成6点伤害");
    expect(strikeMessages.some((content) => content.includes("造成42点伤害"))).toBe(false);
  });

  it("keeps the computed damage when the affix service throws", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀抛异常测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 词缀阶段抛异常不能冒泡成行动失败。
    const service = new ThrowingService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(4);
  });

  it("keeps the computed damage when no LLM service is configured", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "词缀缺 service 测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 未配置推理端：跳过追加，而不是拒绝整个行动。
    const strikeResult = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(4);
  });

  it("adds equipped weapon damage and lets the target's equipped block reduce it", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具伤害测试局",
      world: WEAPON_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const strikeResult = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 6（守护力量现算的伤害）+ 3（已装备武器终值）- 3（修士装备格挡）- 2（铅封提灯格挡）= 4
    expect(monk?.hp).toBe(6);
    expect(state.messages.at(-1)?.content).toContain("造成4点伤害");
  });

  it("brawls with body stats only and ignores the equipped weapon", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, equipment: {} } : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "肉搏测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 没有装备武器也能肉搏：6（力量现算的伤害，不吃装备终值）- 3（修士装备格挡）= 3。
    const brawled = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "brawl",
      target: "提灯修士",
    });
    expect(brawled.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(7);
    expect(state.messages.at(-1)?.kind).toBe("brawl");
    // 公共事件是上帝视角：双方都用名字，结局不混入观察者相对的指代。
    expect(state.messages.at(-1)?.content).toBe(
      "守烬人对提灯修士肉搏，造成3点伤害；提灯修士剩余 HP 7/10。",
    );
  });

  it("adds strength into damage at strike time", async () => {
    const strongWorld = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, stats: { ...actor.stats, strength: 8 } } : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "力量加成测试局",
      world: strongWorld,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });

    const state = await getGameState(handle.db, created.game.slug);
    // 力量 8（本体 6 + 这次加成 2）+ 武器终值 3 = 11，减目标的装备格挡 3 = 8。
    expect(state.messages.at(-1)?.content).toContain("造成8点伤害");
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(2);
  });

  it("settles a static-only weapon without calling the LLM", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "纯静态词缀测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixDamageService();
    const strikeResult = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "strike", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(strikeResult.ok).toBe(true);
    // 纯静态武器没有 agent 词缀：一次 LLM 都不发。
    expect(service.calls).toBe(0);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 6（力量现算的伤害）+ 3（短刃终值）- 3（修士装备格挡）= 6。
    expect(monk?.hp).toBe(4);
    expect(state.messages.some((message) => message.content.includes("造成6点伤害"))).toBe(true);

    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === monk?.id),
    );
    const stageMemory = (await getGameMemories(handle.db, created.game.id)).find(
      (memory) => memory.ownerType === "stage" && memory.ownerId === stage?.id,
    );
    // 公共事件只写总数；逐条分解进舞台记忆。
    expect(stageMemory?.messages.some((message) => message.content.includes("崩口撕开皮肉"))).toBe(
      true,
    );
  });

  it("sums static damage before subtracting block exactly once", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.name === "裂齿短刃"
                  ? {
                      ...item,
                      affixes: {
                        strike: [
                          ...(item.affixes?.strike ?? []),
                          {
                            key: "extra-tear",
                            name: "额外撕裂",
                            content: "造成 2 点伤害",
                            ops: [
                              {
                                kind: "damage" as const,
                                plugin: "affix-flat-damage",
                                version: 1,
                                params: { damageAmount: 2 },
                              },
                            ],
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多静态词缀测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const strikeResult = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // (6 + 3 + 2) - 3 = 8；若每条词缀各减一次 block，只会是 6。
    expect(monk?.hp).toBe(2);
    expect(state.messages.some((message) => message.content.includes("造成8点伤害"))).toBe(true);
  });

  it("still writes a zero-damage hit when static damage is zero", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.name === "裂齿短刃"
                  ? {
                      ...item,
                      affixes: {
                        strike: [
                          {
                            key: "blunt-hit",
                            name: "钝击",
                            content: "造成 0 点伤害",
                            ops: [
                              {
                                kind: "damage" as const,
                                plugin: "affix-flat-damage",
                                version: 1,
                                params: { damageAmount: 0 },
                              },
                            ],
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "零伤害静态词缀测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const strikeResult = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(strikeResult.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(10);
    // 命中照样留一条记录，但不写「造成0点伤害」这种自相矛盾的句子。
    expect(state.messages.some((message) => message.content.includes("没能造成伤害"))).toBe(true);
    expect(state.messages.some((message) => message.content.includes("造成0点伤害"))).toBe(false);
  });

  it("does not read weapon stats or affixes when brawling", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "肉搏不吃词缀测试局",
      world: AFFIX_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const service = new AffixDamageService();
    const brawled = await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "brawl", target: "提灯修士" }] },
      { service, inferenceService: silentService },
    );
    expect(brawled.ok).toBe(true);
    // 词缀挂在武器上，肉搏没有道具可挂，LLM 一次都不该被调用。
    expect(service.calls).toBe(0);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 6（力量现算的伤害）- 3（修士装备格挡）= 3；武器终值与词缀都不参与。
    expect(monk?.hp).toBe(7);
  });

  it("rejects brawl for an actor whose actions do not include it", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? { ...actor, actions: actor.actions.filter((kind) => kind !== "brawl") }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无肉搏能力测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "brawl", target: "提灯修士" }),
    ).rejects.toThrow("不能使用动作: brawl");
  });

  it("rejects strike when the weapon slot is empty", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, equipment: {} } : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无武器挥击测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 没有空手分支：武器槽为空就是错误，随身道具里的裂齿短刃不会顶替。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "strike", target: "提灯修士" }),
    ).rejects.toThrow("不能使用动作: strike");

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(10);
  });

  it("rejects strike when the equipped weapon does not provide it", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) => ({ ...item, actions: [] })),
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无挥击武器测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 装备着武器，但武器没声明 strike：同样拒绝，不静默降级。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "strike", target: "提灯修士" }),
    ).rejects.toThrow("不能使用动作: strike");
  });

  it("only exposes strike when the weapon provides it", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "挥击工具装配测试局",
      world: TEST_WORLD,
    });
    const capture = new ToolCaptureService();
    await runAgentTurn(handle.db, created.game.slug, "守烬人", capture);
    expect(capture.tools).toContain("strike");

    const unarmed = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "无武器工具装配测试局",
      world: {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人" ? { ...actor, equipment: {} } : actor,
        ),
      },
    });
    const bareCapture = new ToolCaptureService();
    await runAgentTurn(handle.db, unarmed.game.slug, "守烬人", bareCapture);
    expect(bareCapture.tools).not.toContain("strike");
    // 固有动作不受影响，只有武器提供的动作消失。
    expect(bareCapture.tools).toContain("say");
  });

  it("exposes all grants in strike/cleave tools and resolves the selected item", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多来源动作工具测试局",
      world: DUAL_GRANT_WORLD,
    });
    const capture = new ToolCaptureService();
    await runAgentTurn(handle.db, created.game.slug, "守烬人", capture);
    const strike = capture.definitions.find((tool) => tool.function.name === "strike");
    const cleave = capture.definitions.find((tool) => tool.function.name === "cleave");
    if (strike === undefined || cleave === undefined) {
      throw new Error("缺少 strike 或 cleave 工具");
    }
    expect(strike.function.parameters.required).toEqual(["itemSeq", "targetSignatureSeq"]);
    const strikeProps = strike.function.parameters.properties as Record<
      string,
      { description?: string }
    >;
    expect(strikeProps.itemSeq?.description).toEqual(expect.stringContaining("裂齿短刃（道具序号"));
    expect(strikeProps.itemSeq?.description).toEqual(expect.stringContaining("骨戒（道具序号"));
    expect(cleave.function.parameters.required).toEqual(["itemSeq", "targets"]);
    expect(
      (cleave.function.parameters.properties as Record<string, unknown>).targets,
    ).toMatchObject({ maxItems: 3 });

    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const keeper = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const ringSeq = keeper?.items.find((item) => item.name === "骨戒")?.seq;
    if (ringSeq === undefined) {
      throw new Error("缺少骨戒");
    }

    // 多来源不传 item 时明确拒绝，不静默取第一条。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "strike", target: "提灯修士" }),
    ).rejects.toThrow("有多件道具提供 strike");

    const struck = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
      item: ringSeq,
    });
    expect(struck.ok).toBe(true);
    const afterStrike = await getGameState(handle.db, created.game.slug);
    const strikeMessage = afterStrike.messages
      .filter((message) => message.kind === "strike")
      .at(-1);
    expect(strikeMessage?.content).toContain("使用骨戒");
    expect(strikeMessage?.content).not.toContain("使用裂齿短刃");
    // 伤害读所选骨戒的数值，而不是裂齿短刃。
    expect(strikeMessage?.content).toContain("造成8点伤害");
  });

  it("rejects cleave beyond the selected item's maxTargets and accepts the larger source", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多来源横扫上限测试局",
      world: DUAL_GRANT_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = gate?.actors.find((actor) => actor.name === "守烬人");
    const targets = (gate?.actors ?? [])
      .filter((actor) => actor.name !== "守烬人")
      .map((actor) => actor.signature.seq);
    const ringSeq = keeper?.items.find((item) => item.name === "骨戒")?.seq;
    const bladeSeq = keeper?.items.find((item) => item.name === "裂齿短刃")?.seq;
    if (ringSeq === undefined || bladeSeq === undefined || targets.length < 3) {
      throw new Error("缺少骨戒、裂齿短刃或三个目标");
    }

    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "cleave",
        targetSignatureSeqs: targets.slice(0, 3),
        item: bladeSeq,
      }),
    ).rejects.toThrow("一次最多横扫 2 个目标");

    const swept = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "cleave",
      targetSignatureSeqs: targets.slice(0, 3),
      item: ringSeq,
    });
    expect(swept.ok).toBe(true);
    const after = await getGameState(handle.db, created.game.slug);
    expect(
      after.messages
        .filter((message) => message.kind === "cleave")
        .every((message) => message.content.includes("使用骨戒")),
    ).toBe(true);
  });

  it("gives an owned item to a living actor in the same stage", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "给予测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
    });
    expect(given.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.items.map((item) => item.name)).toContain("裂齿短刃");
    expect(state.messages.at(-1)?.kind).toBe("give");

    const memories = await getGameMemories(handle.db, created.game.id);
    const monkMemory = memories.find((memory) => memory.name === "提灯修士");
    expect(monkMemory?.messages.some((message) => message.content.includes("你收到道具"))).toBe(
      true,
    );
  });

  it("keeps items with different keys as separate rows", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "道具 key 不同测试局",
      world: SECOND_BLADE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
    });
    expect(given.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const monk = actors.find((actor) => actor.name === "提灯修士");
    const blades =
      monk?.items.filter(
        (item) => item.key === "cracked-blade" || item.key === "cracked-blade-copy",
      ) ?? [];
    expect(blades).toHaveLength(2);
    expect(blades.map((item) => [item.key, item.name, item.count]).sort()).toEqual([
      ["cracked-blade", "裂齿短刃", 1],
      ["cracked-blade-copy", "裂齿副刃", 1],
    ]);
  });

  it("equips items by seq", async () => {
    const world = {
      ...ITEM_WORLD,
      actors: ITEM_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: {},
              items: [...actor.items, SECOND_BLADE],
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同名道具按序号穿戴测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const keeper = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const blades =
      keeper?.items.filter(
        (item) => item.key === "cracked-blade" || item.key === "cracked-blade-copy",
      ) ?? [];
    expect(blades).toHaveLength(2);
    const chosen = blades.find((item) => item.key === "cracked-blade-copy");
    if (!chosen) {
      throw new Error("缺少第二把裂齿短刃");
    }

    const equipped = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "equip",
      item: chosen.seq,
    });
    expect(equipped.ok).toBe(true);

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    const viewed = view.viewer.items.find((item) => item.itemSeq === chosen.seq);
    const other = view.viewer.items.find(
      (item) => item.name === "裂齿短刃" && item.itemSeq !== chosen.seq,
    );
    expect(viewed?.wornSlot?.key).toBe("weapon");
    expect(other?.wornSlot).toBeUndefined();
  });

  it("merges stackable same-class items and concatenates components", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同类消耗品合并测试局",
      world: STACK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const actors = before.world.stages.flatMap((stage) => stage.actors);
    const monk = actors.find((actor) => actor.name === "提灯修士");
    const keeper = actors.find((actor) => actor.name === "守烬人");
    if (!monk || !keeper) {
      throw new Error("缺少提灯修士或守烬人");
    }
    const components = [
      {
        key: "dried-herb-root",
        name: "药草根",
        look: "一截晒干的根茎。",
        kind: "material" as const,
        count: 2,
        components: [],
      },
    ];
    const incomingComponents = [
      {
        key: "dried-herb-leaf",
        name: "药草叶",
        look: "皱缩的叶片。",
        kind: "material" as const,
        count: 1,
        components: [],
      },
    ];
    await handle.db
      .update(actorItems)
      .set({ key: "dried-herb", name: "干药草", look: "晒干的药草。", components })
      .where(and(eq(actorItems.actorId, monk.id), eq(actorItems.key, "dried-herb-copy")));
    await handle.db
      .update(actorItems)
      .set({ components: incomingComponents })
      .where(and(eq(actorItems.actorId, keeper.id), eq(actorItems.key, "dried-herb")));

    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "干药草"),
    });
    expect(given.ok).toBe(true);

    const rows = await handle.db.select().from(actorItems).where(eq(actorItems.actorId, monk.id));
    const herbs = rows.filter((item) => item.key === "dried-herb");
    expect(herbs).toHaveLength(1);
    expect(herbs[0]).toMatchObject({
      name: "干药草",
      look: "晒干的药草。",
      components: [...components, ...incomingComponents],
      count: 3,
    });
  });

  it("materializes recursive components and preserves them across transfers", async () => {
    const components = [
      {
        key: "relic-core",
        name: "遗物芯",
        look: "一截发黑的指骨。",
        kind: "material" as const,
        count: 2,
        components: [
          {
            key: "relic-dust",
            name: "遗物骨粉",
            look: "细白的骨粉。",
            kind: "material" as const,
            components: [],
          },
        ],
      },
    ];
    const world = {
      ...ITEM_WORLD,
      actors: ITEM_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "relic-box",
                  name: "骨制遗物",
                  look: "几截骨头用旧线缠在一起。",
                  kind: "special" as const,
                  count: 1,
                  components,
                },
              ],
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "递归组合物化测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const keeper = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const carried = keeper?.items.find((item) => item.key === "relic-box");
    expect(carried?.components).toEqual(components);

    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "骨制遗物"),
    });
    expect(given.ok).toBe(true);
    const after = await getGameState(handle.db, created.game.slug);
    const monk = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.items.find((item) => item.key === "relic-box")?.components).toEqual(components);
  });

  it("keeps non-stackable same-key items as separate rows", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "不可堆叠道具同 key 分列测试局",
      world: SECOND_BLADE_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const actors = before.world.stages.flatMap((stage) => stage.actors);
    const monk = actors.find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db
      .update(actorItems)
      .set({ key: "cracked-blade", name: "裂齿短刃" })
      .where(and(eq(actorItems.actorId, monk.id), eq(actorItems.key, "cracked-blade-copy")));

    const given = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "give",
      target: "提灯修士",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
    });
    expect(given.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const monkAfter = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const blades = monkAfter?.items.filter((item) => item.key === "cracked-blade") ?? [];
    expect(blades).toHaveLength(2);
    expect(blades.map((item) => item.count)).toEqual([1, 1]);
    expect(new Set(blades.map((item) => item.seq)).size).toBe(2);
  });

  it("merges a picked-up stackable item into an existing same-key row", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "拾取同类消耗品合并测试局",
      world: STACK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const gate = before.world.stages.find((stage) => stage.name === "灰烬门廊");
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }
    await handle.db
      .update(stageItems)
      .set({ key: "dried-herb", name: "干药草", look: "晒干的药草。" })
      .where(and(eq(stageItems.stageId, gate.id), eq(stageItems.key, "dried-herb-stage")));

    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      item: await zoneItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "干药草"),
    });
    expect(picked.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const afterGate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = afterGate?.actors.find((actor) => actor.name === "守烬人");
    const herbs = keeper?.items.filter((item) => item.key === "dried-herb") ?? [];
    expect(herbs).toHaveLength(1);
    expect(herbs[0]).toMatchObject({ name: "干药草", look: "晒干的药草。", count: 3 });
    expect(
      afterGate?.zones.flatMap((zone) => zone.items).some((item) => item.key === "dried-herb"),
    ).toBe(false);
  });

  it("keeps non-stackable same-key rows separate on pickup", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "拾取不可堆叠道具分列测试局",
      world: STACK_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const before = await getGameState(handle.db, created.game.slug);
    const gate = before.world.stages.find((stage) => stage.name === "灰烬门廊");
    if (!gate) {
      throw new Error("缺少灰烬门廊");
    }
    await handle.db
      .update(stageItems)
      .set({ key: "spare-key", name: "备用钥匙" })
      .where(and(eq(stageItems.stageId, gate.id), eq(stageItems.key, "spare-key-stage")));

    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      item: await zoneItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "备用钥匙"),
    });
    expect(picked.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const afterGate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = afterGate?.actors.find((actor) => actor.name === "守烬人");
    const keys = keeper?.items.filter((item) => item.key === "spare-key") ?? [];
    expect(keys).toHaveLength(2);
    expect(keys.map((item) => item.count)).toEqual([1, 1]);
    expect(new Set(keys.map((item) => item.seq)).size).toBe(2);
    expect(
      afterGate?.zones.flatMap((zone) => zone.items).some((item) => item.key === "spare-key"),
    ).toBe(false);
  });

  it("picks up a stage item into the actor items", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "拾取测试局",
      world: ITEM_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const picked = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "pickup",
      item: await zoneItemSeq(handle.db, created.game.slug, "灰烬门廊", "门闩", "测试火把"),
    });
    expect(picked.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    const gate = state.world.stages.find((stage) => stage.name === "灰烬门廊");
    const keeper = gate?.actors.find((actor) => actor.name === "守烬人");
    expect(gate?.zones.flatMap((zone) => zone.items)).toEqual([]);
    const torch = keeper?.items.find((item) => item.name === "测试火把");
    expect(torch).toMatchObject({
      key: "test-torch",
      count: 1,
      stats: { damage: 7, block: 1 },
    });
  });

  it("mounts a scenery item on a zone without exposing it as pickup", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "区域布景测试局",
      world: ZONE_SCENERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    const zone = stage?.zones.find((candidate) => candidate.key === "latch");
    const scenery = zone ? sceneryOf(zone.items) : undefined;
    if (!stage || !zone || !scenery) {
      throw new Error("缺少区域布景");
    }
    expect(scenery.name).toBe("墙上的暗格");
    expect(zone.items.filter((item) => item.kind !== "scenery").map((item) => item.name)).toEqual([
      "测试火把",
    ]);
    expect(zone.items.map((item) => item.name)).toContain("墙上的暗格");
    expect((await resolveStageSceneryBySeq(handle.db, stage.id, scenery.seq)).name).toBe(
      "墙上的暗格",
    );

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(
      sceneryOf(view.stage?.zones.find((candidate) => candidate.key === "latch")?.items ?? [])
        ?.name,
    ).toBe("墙上的暗格");
    const { actions } = await readActorActions(handle.db, created.game.slug, "守烬人");
    expect(actions.find((action) => action.kind === "use")?.sceneryItems ?? []).toContainEqual({
      itemSeq: scenery.seq,
      label: "墙上的暗格",
    });

    await expect(resolveStageItemBySeq(handle.db, stage.id, zone, scenery.seq)).rejects.toThrow(
      /布景道具不能拾取/,
    );
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "pickup",
        item: scenery.seq,
      }),
    ).rejects.toThrow(/布景道具不能拾取/);
  });

  it("mounts multiple scenery items on both a zone and a gate", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多布景容器测试局",
      world: MULTI_SCENERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    const zone = stage?.zones.find((candidate) => candidate.key === "latch");
    const gate = stage?.gates.find((candidate) => candidate.key === "latch");
    if (!stage || !zone || !gate) {
      throw new Error("缺少灰烬门廊的容器");
    }
    const zoneScenery = zone.items.filter((item) => item.kind === "scenery");
    const gateScenery = gate.items.filter((item) => item.kind === "scenery");
    expect(zoneScenery.map((item) => item.name)).toEqual(["墙上的暗格", "第二层暗格"]);
    expect(gateScenery.map((item) => item.name)).toEqual(["锁孔", "副锁孔"]);

    for (const scenery of [...zoneScenery, ...gateScenery]) {
      expect((await resolveStageSceneryBySeq(handle.db, stage.id, scenery.seq)).name).toBe(
        scenery.name,
      );
    }

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(view.stage?.zones.find((candidate) => candidate.key === "latch")?.items).toEqual(
      expect.arrayContaining(
        zoneScenery.map((item) => expect.objectContaining({ name: item.name })),
      ),
    );
    expect(view.stage?.gates.find((candidate) => candidate.key === "latch")?.items).toEqual(
      expect.arrayContaining(
        gateScenery.map((item) => expect.objectContaining({ name: item.name })),
      ),
    );

    const { actions } = await readActorActions(handle.db, created.game.slug, "守烬人");
    expect(actions.find((action) => action.kind === "use")?.sceneryItems ?? []).toEqual(
      expect.arrayContaining([
        ...zoneScenery.map((item) => ({ itemSeq: item.seq, label: item.name })),
        ...gateScenery.map((item) => ({ itemSeq: item.seq, label: item.name })),
      ]),
    );
    expect(actions.find((action) => action.kind === "pickup")?.stageItems ?? []).not.toContain(
      "墙上的暗格",
    );
  });

  it("rejects use of a damaging affix on the current stage or scenery", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "伤害词缀目标校验测试局",
      world: WEAPON_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "use",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃"),
        stage: "灰烬门廊",
      }),
    ).rejects.toThrow("伤害词缀需要角色目标，不能作用于舞台或布景");
  });

  it("records where an item was used on a stage without completing the game", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台使用描述测试局",
      world: SEALED_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "move",
      to: SEALED_STAGE_NAME,
    });
    const lockSeq = created.world.stages
      .find((stage) => stage.name === SEALED_STAGE_NAME)
      ?.gates.find((gate) => gate.key === "keyhole")
      ?.items.find((item) => item.kind === "scenery")?.seq;
    if (lockSeq === undefined) {
      throw new Error("缺少锁孔布景");
    }

    const used = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "use",
      item: await actorItemSeq(handle.db, created.game.slug, "守烬人", SEALED_KEY_NAME),
      stage: SEALED_STAGE_NAME,
      targetItem: lockSeq,
    });
    expect(used.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.status).toBe("active");
    expect(state.messages.at(-1)?.content).toContain("的锁孔");
    expect(state.messages.some((message) => message.kind === "game_completed")).toBe(false);

    const memories = await getGameMemories(handle.db, created.game.id);
    const stageMemory = memories.find((memory) => memory.name === SEALED_STAGE_NAME);
    expect(stageMemory?.messages.some((message) => message.content.includes("的锁孔"))).toBe(true);
  });

  it("only accepts scenery exposed by the current stage", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台布景校验测试局",
      world: SEALED_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "move",
      to: SEALED_STAGE_NAME,
    });

    // 玩家入口绕过 parseUse；resolveUse 必须按当前舞台的布景集校验。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "use",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", SEALED_KEY_NAME),
        stage: SEALED_STAGE_NAME,
        targetItem: 999,
      }),
    ).rejects.toThrow("当前舞台没有这件布景道具: 999");

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1); // 只有移动作业成功，错误目标没有落账。

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    const contents = keeperMemory?.messages.map((message) => message.content) ?? [];
    expect(contents.some((content) => content.includes("使用了"))).toBe(false);
  });

  it("rejects use targeting another stage by stable seq", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台目标校验测试局",
      world: SEALED_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    // 玩家入口把舞台名归一成序号；resolveUse 只收当前舞台。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "use",
        item: await actorItemSeq(handle.db, created.game.slug, "守烬人", SEALED_KEY_NAME),
        stage: SEALED_STAGE_NAME,
      }),
    ).rejects.toThrow("只能对当前所在舞台使用道具");
  });

  it("rejects unknown scenery from NPC plans before writing memory", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "NPC 舞台布景测试局",
      world: SEALED_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "move",
      to: SEALED_STAGE_NAME,
    });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    const sealedStage = state.world.stages.find((stage) => stage.name === SEALED_STAGE_NAME);
    if (!sealedStage) {
      throw new Error(`缺少舞台: ${SEALED_STAGE_NAME}`);
    }

    const sealedKey = keeper.items.find((item) => item.name === SEALED_KEY_NAME);
    if (!sealedKey) {
      throw new Error(`缺少道具: ${SEALED_KEY_NAME}`);
    }
    // NPC plan 与玩家接管共用 resolveUse；模型写错也只能得到通用拒绝。
    const agentResult = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper.id,
      {
        actions: [
          {
            kind: "use",
            itemSeq: itemSeqOf(sealedKey.seq),
            targetStageSeq: stageSeqOf(sealedStage.seq),
            targetItemSeq: itemSeqOf(999),
          },
        ],
      },
      true,
    );
    expect(agentResult.ok).toBe(false);
    expect(agentResult.rejection).toContain("当前舞台没有这件布景道具: 999");

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    const contents = keeperMemory?.messages.map((message) => message.content) ?? [];
    expect(contents.some((content) => content.includes("使用了"))).toBe(false);
  });
});

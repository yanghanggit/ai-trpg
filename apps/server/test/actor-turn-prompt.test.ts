import { describe, expect, it } from "vitest";
import { buildAnnounceTool } from "../src/game/actions/actor/announce";
import { buildCallTool } from "../src/game/actions/actor/call";
import { buildLootTool } from "../src/game/actions/actor/loot";
import { buildSayTool } from "../src/game/actions/actor/say";
import { buildStealTool } from "../src/game/actions/actor/steal";
import { TURN_LIMITS } from "../src/game/actions/actor/turn-limits";
import { buildWhisperTool } from "../src/game/actions/actor/whisper";
import { CONCEALMENT_BOUNDARY_SENTENCE, isDialogueKind } from "../src/game/actions/catalog";
import type { ActorTurnContext } from "../src/game/agents/actor-turn/context";
import { renderTask } from "../src/game/agents/actor-turn/prompt";
import { buildIterationHint, renderHints } from "../src/game/agents/actor-turn/prompt-hints";
import {
  ACTOR_LOOKUP_TOOL_NAMES,
  ACTOR_MEMORY_TOOL_NAMES,
  buildActorLookStageTool,
  buildGetSelfDetailTool,
  buildGetSelfTool,
  buildGetVisitedStagesTool,
  buildQueryTool,
  buildRecallRouteTool,
  buildRecallSelfTool,
  buildRecognizeIdentityTool,
  parseKeywords,
  parseLookStage,
  parseSelfDetail,
  parseSelfSections,
} from "../src/game/agents/actor-turn/tools";
import type { ActionKind } from "../src/game/kernel/actor-action";
import { itemSeqOf, signatureSeqOf } from "../src/game/kernel/addressing/refs";

/**
 * 任务提示词的骨架与提示：环境段要 state，这里只测不依赖 state 的部分。
 *
 * 守两件事：一是提示只放跨工具的先后顺序与取舍，二是单工具的契约留在工具描述里
 * （下沉过的那几条规则在这里反向确认，免得被顺手删掉）。
 */
function stubContext(input: {
  allowed?: ActionKind[];
  targets?: number[];
  unknown?: boolean;
  concealed?: boolean;
}): ActorTurnContext {
  const others = (input.targets ?? []).map((seq, index) => ({
    id: `actor-${index}`,
    signature: { seq },
  }));
  return {
    allowed: input.allowed ?? [],
    targets: input.targets ?? [],
    others,
    address: (id: string) => {
      const index = others.findIndex((actor) => actor.id === id);
      const seq = input.targets?.[index];
      return {
        signatureSeq: seq ?? null,
        appearance: "",
        isSelf: false,
        unnamedOrAmbiguous: input.unknown ?? false,
      };
    },
    current: { actor: { concealed: input.concealed ?? false } },
  } as unknown as ActorTurnContext;
}

function descriptionOf(tool: { function: { description: string } }): string {
  return tool.function.description;
}

describe("actor 任务提示词", () => {
  it("把查询工具与写认知工具分组，名字与工具定义同源", () => {
    const lookup = [
      buildActorLookStageTool([], []),
      buildGetSelfTool(),
      buildGetSelfDetailTool([], []),
      buildGetVisitedStagesTool(),
      buildQueryTool(),
      buildRecallSelfTool(),
    ].map((tool) => tool.function.name);
    const memory = [buildRecallRouteTool(), buildRecognizeIdentityTool([signatureSeqOf(1)])].map(
      (tool) => tool.function.name,
    );

    expect(ACTOR_LOOKUP_TOOL_NAMES).toEqual(lookup);
    expect(ACTOR_MEMORY_TOOL_NAMES).toEqual(memory);

    // 两组都要在「查与记」那一步点名，否则模型不知道能问什么、能记什么。
    const task = renderTask(stubContext({}), 3);
    for (const name of [...lookup, ...memory]) {
      expect(task).toContain(name);
    }
  });

  it("查与记分清自动记入与显式认知", () => {
    const task = renderTask(stubContext({}), 3);
    const step1 = task.slice(task.indexOf("1. "), task.indexOf("2. "));

    expect(step1).toContain("查到的知识条目会自动记进你的记忆");
    expect(step1).toContain("写进你自己的认知");
    expect(step1).toContain(ACTOR_LOOKUP_TOOL_NAMES.join("、"));
    expect(step1).toContain(ACTOR_MEMORY_TOOL_NAMES.join("、"));
    expect(step1).toContain("都不占行动名额");
  });

  it("细节查询写成按需，不逼模型每回合都查", () => {
    const task = renderTask(stubContext({}), 5);
    const step1 = task.slice(task.indexOf("1. "), task.indexOf("2. "));

    expect(step1).toContain("环境段只给现场索引与核心读数，够用就不必再查");
    expect(step1).toContain("需要定点细看舞台内角色或道具时用 look_stage");
    expect(step1).toContain("自身信息索引用 get_self");
    expect(step1).toContain("道具细节与状态效果说明用 get_self_detail");
    expect(step1).toContain("互不依赖的查询可以放在同一次回复里一并发出");
  });

  it("提示不复述单个工具的契约", () => {
    const hints = renderHints(
      stubContext({ allowed: ["strike", "cleave", "examine", "steal", "loot", "call", "use"] }),
    );

    // 这些规则已经住在工具描述里：传音身份、偷与搜刮的分工、只读工具各自看什么、看全自己。
    expect(hints).not.toContain("传音");
    expect(hints).not.toContain("活人用 steal");
    expect(hints).not.toContain("look_stage");
    expect(hints).not.toContain("get_visited_stages");
    expect(hints).not.toContain("recall_route");
    expect(hints).not.toContain("要看自己的完整信息");
  });

  it("提示只放跨工具的先后顺序与取舍", () => {
    const hints = renderHints(
      stubContext({ allowed: ["strike", "cleave", "examine", "steal", "loot", "use"] }),
    );

    // 取物前的顺序与代价；尸体掉落道具是现场可见，搜刮不必先查看。
    expect(hints).toContain("先 examine 看清");
    expect(hints).toContain("查看会惊动目标");
    expect(hints).toContain("尸体的掉落道具在当前环境里直接列出");
    // 穿着不影响 use：只看那件道具自己有没有使用词缀。
    expect(hints).not.toContain("equip");
    expect(hints).not.toContain("unequip");
    // 有武器时不再劝 brawl，也不说无法攻击。
    expect(hints).not.toContain("brawl");
    expect(hints).not.toContain("无法发起攻击");
  });

  it("只有搜刮、没有窃取时不提醒先查看", () => {
    const hints = renderHints(stubContext({ allowed: ["examine", "loot"] }));
    expect(hints).toContain("尸体的掉落道具在当前环境里直接列出");
    expect(hints).not.toContain("先 examine 看清");
    // 只有窃取、没有搜刮时不提掉落道具。
    const stealOnly = renderHints(stubContext({ allowed: ["examine", "steal"] }));
    expect(stealOnly).toContain("先 examine 看清");
    expect(stealOnly).not.toContain("掉落道具");
  });

  it("位移动作可用时说明它恒排最后", () => {
    const hints = renderHints(stubContext({ allowed: ["move", "say"] }));
    expect(hints).toContain("move 恒排在本回合最后");
    expect(hints).toContain("按出发舞台解析");
    expect(renderHints(stubContext({ allowed: ["say"] }))).not.toContain("恒排在本回合最后");
  });

  it("没有出手方式时说清不能攻击", () => {
    expect(renderHints(stubContext({ allowed: ["wait"] }))).toContain("无法发起攻击");
    expect(renderHints(stubContext({ allowed: ["brawl"] }))).toContain("近战只能用 brawl");
  });

  it("有对话动作时提醒性格与禁忌按处境触发", () => {
    expect(renderHints(stubContext({ allowed: ["say"] }))).toContain(
      "性格、禁忌与秘密按处境触发，不主动展示设定",
    );
    expect(renderHints(stubContext({ allowed: ["wait"] }))).not.toContain("性格、禁忌与秘密");
  });

  it("名单里还有未命名或重名角色时才提醒起名", () => {
    expect(renderHints(stubContext({ targets: [1], unknown: false }))).not.toContain(
      "recognize_identity",
    );
    expect(renderHints(stubContext({ targets: [1, 7], unknown: true }))).toContain(
      "recognize_identity",
    );
  });

  it("三步流程按「查与记 → 做 → 终结」给出额度与本回合可用的动作", () => {
    const task = renderTask(stubContext({ allowed: ["say", "move"] }), 5);

    expect(task).toContain("# 本回合任务");
    expect(task).toContain(
      `约束：最多 ${TURN_LIMITS.dialogue} 句对话、${TURN_LIMITS.cognition} 条认知、5 次推理；` +
        "动作段只取自身、换装、对外、位置四类之一（自身类至多 1 个、换装类不限条数、对外类至多 1 个、位置类至多 1 个）",
    );
    expect(task).toContain("1. 查与记");
    // 第 2 步按动作段类别分组：模型直接看得到每个工具属于哪一类。
    expect(task).toContain(
      "2. 做动作：动作段只能取自身、换装、对外、位置中的一类。整回合累计：一旦暂存了某一类动作，本回合后续只保留该类动作工具；要换类请下回合。",
    );
    expect(task).toContain("- 位置类：move（");
    expect(task).not.toContain("- 换装类：");
    expect(task).toContain("对话单独一类，可以连说几句：say（");
    expect(task).toContain("一次说话是这一回合对目标说的一整段话");
    expect(task).toContain("多句请写在同一个 message 里");
    expect(task).toContain("原地观望也要显式加入 wait");
    expect(task).not.toContain("兜底");
    expect(task).toContain("3. 终结：finish_actor_turn 与动作工具在同一回复里调用");
    expect(task).not.toContain("一起提交");
  });

  it("跨类工具分列在不同类目下，避免模型把换装与位置混提交", () => {
    const task = renderTask(stubContext({ allowed: ["equip", "unequip", "move"] }), 5);
    const step2 = task.slice(task.indexOf("2. "), task.indexOf("3. "));

    expect(step2).toContain("- 换装类：equip（");
    expect(step2).toContain("unequip（");
    expect(step2).toContain("- 位置类：move（");
    expect(step2).toContain("整回合累计");
    expect(step2).toContain("本回合后续只保留该类动作工具");
    expect(step2).toContain("要换类请下回合");
    // 换装工具不出现在位置类那一行，反之亦然。
    const wearLine = step2.split("\n").find((line) => line.startsWith("- 换装类：")) ?? "";
    const positionLine = step2.split("\n").find((line) => line.startsWith("- 位置类：")) ?? "";
    expect(wearLine).not.toContain("move（");
    expect(positionLine).not.toContain("equip（");
    // 没有可用动作的类别不出现。
    expect(step2).not.toContain("- 对外类：");
    expect(step2).not.toContain("- 自身类：");
  });

  it("只有对话可用时，第 2 步改说说话，不留下空的动作清单", () => {
    const task = renderTask(stubContext({ allowed: ["say", "announce"] }), 4);

    expect(task).toContain("2. 说话：say（");
    expect(task).toContain("announce（");
    expect(task).toContain("多句请写在同一个 message 里");
    expect(task).not.toContain("2. 做动作");
  });

  it("隐匿中另起一段，说清哪些动作会先现身", () => {
    const concealed = renderTask(stubContext({ concealed: true }), 3);

    // 独立成段：混在流程里会被当成「提交」的一部分读过去。
    expect(concealed).toContain(`\n\n${CONCEALMENT_BOUNDARY_SENTENCE}`);
    expect(renderTask(stubContext({}), 3)).not.toContain("你在隐匿中");
  });

  it("现身清单与 isDialogueKind 无关：传音是对话动作但不现身，窃取现身", () => {
    const revealing = CONCEALMENT_BOUNDARY_SENTENCE.split("；")[0]?.split("：")[1] ?? "";
    const quiet = CONCEALMENT_BOUNDARY_SENTENCE.split("；")[1] ?? "";

    expect(revealing).toContain("窃取");
    expect(revealing).not.toContain("传音");
    expect(quiet).toContain("传音");
    // 换装可能与隐匿来源耦合，不写死「不会」。
    expect(quiet).not.toContain("穿上");
    expect(quiet).not.toContain("脱下");
    expect(isDialogueKind("call")).toBe(true);
  });
});

describe("本回合临时指示", () => {
  it("给了非空提示才追加一段，空串不留标题", () => {
    const withHint = renderTask(stubContext({}), 3, "先看清北侧门洞，再决定是否过去。");
    expect(withHint).toContain("## 本回合临时指示\n先看清北侧门洞，再决定是否过去。");

    expect(renderTask(stubContext({}), 3)).not.toContain("本回合临时指示");
    expect(renderTask(stubContext({}), 3, "   ")).not.toContain("本回合临时指示");
  });
});

describe("迭代进度提示", () => {
  it("无草稿时报进度并写明尚未暂存", () => {
    const hint = buildIterationHint({
      iteration: 1,
      maxIterations: 5,
      finishTurn: "finish_actor_turn",
      draft: null,
      lockedSegmentClass: null,
    });

    expect(hint).toContain("第 1/5 次推理，还剩 4 次");
    expect(hint).toContain("尚未暂存任何行动或认知");
    expect(hint).toContain("未调用 finish_actor_turn 前，暂存的动作与认知不会落账");
    expect(hint).not.toContain("# 最后一次推理");
  });

  it("有草稿时给出计划摘要与动作段锁定", () => {
    const hint = buildIterationHint({
      iteration: 2,
      maxIterations: 5,
      finishTurn: "finish_actor_turn",
      draft: { actions: [{ kind: "wait" }] },
      lockedSegmentClass: "position",
    });

    expect(hint).toContain("已暂存：当前计划（对话 0/4 句，剩余 4 句）：wait");
    expect(hint).toContain("动作段已锁定为位置类");
    expect(hint).not.toContain("尚未暂存");
  });

  it("只有认知时不把草稿报成空计划", () => {
    const hint = buildIterationHint({
      iteration: 2,
      maxIterations: 5,
      finishTurn: "finish_actor_turn",
      draft: {
        actions: [],
        identities: [{ targetSignatureSeq: signatureSeqOf(2), name: "提灯修士", note: "" }],
      },
      lockedSegmentClass: null,
    });

    expect(hint).toContain(`认知 1/${TURN_LIMITS.cognition} 条`);
    expect(hint).toContain("（无动作）");
    expect(hint).not.toContain("尚未暂存");
  });

  it("最后一次迭代把进度与终结要求合成一条", () => {
    const hint = buildIterationHint({
      iteration: 5,
      maxIterations: 5,
      finishTurn: "finish_actor_turn",
      draft: null,
      lockedSegmentClass: null,
    });

    expect(hint).toContain("第 5/5 次推理，还剩 0 次");
    expect(hint).toContain("同时调用动作工具与 finish_actor_turn");
    expect(hint.match(/# 最后一次推理/g)).toHaveLength(1);
    expect(hint.match(/# 推理进度/g)).toHaveLength(1);
  });
});

describe("工具描述承接的单工具契约", () => {
  it("对话工具说清一次调用就是一整段话", () => {
    for (const tool of [
      buildSayTool([]),
      buildWhisperTool([]),
      buildAnnounceTool(),
      buildCallTool(),
    ]) {
      expect(descriptionOf(tool)).toContain("一整段");
    }
    for (const tool of [
      buildSayTool([]),
      buildWhisperTool([]),
      buildAnnounceTool(),
      buildCallTool(),
    ]) {
      const parameters = tool.function.parameters as {
        properties?: Record<string, { description?: string }>;
      };
      expect(parameters.properties?.message?.description).toContain("多句写在同一段里");
      expect(parameters.properties?.message?.description).toContain("自然口语");
      expect(parameters.properties?.message?.description).toContain("不写动作、心理、旁白");
      expect(
        (parameters.properties as Record<string, { description?: string }>).tags?.description,
      ).toContain("自由短词");
    }
  });

  it("call 说清传音与身份", () => {
    expect(descriptionOf(buildCallTool())).toContain("自称");
  });

  it("recognize_identity 说清目标序号只能来自名单", () => {
    const description = descriptionOf(buildRecognizeIdentityTool([]));
    expect(description).toContain("只写进你自己的记忆");
    expect(description).toContain("不要凭印象");
    // 名额由任务提示词说，工具描述不替调度说话。
    expect(description).not.toContain("行动名额");
  });

  it("steal / loot 各自说清边界，不引用别的动作", () => {
    const steal = buildStealTool([]);
    const stealParameters = steal.function.parameters as {
      properties: Record<string, { description?: string }>;
    };
    expect(descriptionOf(steal)).toContain("拿不走目标穿戴中的东西");
    expect(descriptionOf(steal)).toContain("目标会察觉");
    expect(descriptionOf(steal)).not.toMatch(/loot|examine/);
    expect(stealParameters.properties.itemSeq?.description).not.toContain("examine");

    const loot = descriptionOf(buildLootTool([]));
    expect(loot).toContain("尸体的掉落道具");
    expect(loot).toContain("在场的人都看得见");
    expect(loot).not.toContain("steal");
  });

  it("query / recall_self 的关键词用字符串数组约束输入", () => {
    for (const tool of [buildQueryTool(), buildRecallSelfTool()]) {
      const keywords = (
        tool.function.parameters as {
          properties: Record<
            string,
            {
              type?: string;
              items?: unknown;
              minItems?: number;
              maxItems?: number;
              description?: string;
            }
          >;
        }
      ).properties.keywords;
      expect(keywords?.type).toBe("array");
      expect(keywords?.items).toMatchObject({ type: "string" });
      expect(keywords?.minItems).toBe(2);
      expect(keywords?.maxItems).toBe(4);
      expect(keywords?.description).toContain('["旧事", "关系"]');
    }
    expect(parseKeywords({ keywords: ["棺材", "符文"] })).toBe("棺材 符文");
    expect(() => parseKeywords({ keywords: "棺材 符文" })).toThrow("keywords 需要字符串数组");
    expect(() => parseKeywords({ keywords: [] })).toThrow("keywords 不能为空");
    expect(() => parseKeywords({ keywords: ["棺材", 2] })).toThrow("非空字符串");
  });

  it("look_stage / get_self / get_self_detail 的参数受可见范围与枚举约束", () => {
    const look = buildActorLookStageTool(
      [signatureSeqOf(7)],
      [{ seq: itemSeqOf(3), name: "短刃" }],
    );
    const lookProperties = (
      look.function.parameters as {
        properties: Record<
          string,
          { type?: string; items?: { enum?: number[] }; minItems?: number }
        >;
      }
    ).properties;
    expect(lookProperties.actors?.type).toBe("array");
    expect(lookProperties.actors?.items?.enum).toEqual([7]);
    expect(lookProperties.items?.type).toBe("array");
    expect(lookProperties.items?.items?.enum).toEqual([3]);
    expect(lookProperties.items?.minItems).toBe(1);
    expect((look.function.parameters as { required?: string[] }).required).toEqual([]);
    expect(parseLookStage({ actors: [7] })).toEqual({ actorSeqs: [7], itemSeqs: [] });
    expect(parseLookStage({ items: [3, 4] })).toEqual({ actorSeqs: [], itemSeqs: [3, 4] });
    expect(parseLookStage({})).toEqual({ actorSeqs: [], itemSeqs: [] });
    expect(() => parseLookStage({ actors: [] })).toThrow("不能为空");
    expect(() => parseLookStage({ actors: [7, 7] })).toThrow("不能重复");
    expect(() => parseLookStage({ actors: ["x"] })).toThrow("必须是正整数");

    const detail = buildGetSelfDetailTool([{ seq: itemSeqOf(2), name: "短刃" }], ["饥饿"]);
    const detailProperties = (
      detail.function.parameters as {
        properties: Record<string, { type?: string; items?: { enum?: (number | string)[] } }>;
      }
    ).properties;
    expect(detailProperties.itemSeqs?.items?.enum).toEqual([2]);
    expect(detailProperties.statusEffectNames?.items?.enum).toEqual(["饥饿"]);
    expect(parseSelfDetail({ itemSeqs: [2] })).toEqual({ itemSeqs: [2], statusEffectNames: [] });
    expect(parseSelfDetail({ statusEffectNames: ["饥饿"] })).toEqual({
      itemSeqs: [],
      statusEffectNames: ["饥饿"],
    });
    expect(parseSelfDetail({})).toEqual({ itemSeqs: [], statusEffectNames: [] });
    expect(() => parseSelfDetail({ itemSeqs: [] })).toThrow("不能为空");
    expect(() => parseSelfDetail({ statusEffectNames: [""] })).toThrow("非空字符串");

    const self = buildGetSelfTool();
    const sections = (
      self.function.parameters as {
        properties: { sections: { type?: string; items?: { enum?: string[] }; minItems?: number } };
      }
    ).properties.sections;
    expect(sections.type).toBe("array");
    expect(sections.items?.enum).toEqual([
      "appearance",
      "stats",
      "equipment",
      "statusEffects",
      "items",
    ]);
    expect(parseSelfSections({})).toEqual([
      "appearance",
      "stats",
      "equipment",
      "statusEffects",
      "items",
    ]);
    expect(parseSelfSections({ sections: ["items", "stats"] })).toEqual(["items", "stats"]);
    expect(() => parseSelfSections({ sections: ["unknown"] })).toThrow("sections 只能取");
    expect(() => parseSelfSections({ sections: [] })).toThrow("需要非空数组");
  });

  it("get_self / look_stage 说清范围与代价", () => {
    expect(descriptionOf(buildGetSelfTool())).toContain("全部道具");
    expect(descriptionOf(buildGetSelfTool())).not.toContain("行动名额");
    expect(descriptionOf(buildActorLookStageTool([], []))).toContain("看不了别的舞台");
  });
});

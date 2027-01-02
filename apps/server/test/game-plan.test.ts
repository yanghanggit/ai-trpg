import { describe, expect, it } from "vitest";
import { buildAnnounceTool, parseAnnounce } from "../src/game/actions/actor/announce";
import { buildBrawlTool, parseBrawl } from "../src/game/actions/actor/brawl";
import { buildCallTool, parseCall } from "../src/game/actions/actor/call";
import { buildCleaveTool, parseCleave } from "../src/game/actions/actor/cleave";
import { buildEquipTool, parseEquip } from "../src/game/actions/actor/equip";
import { buildExamineTool, parseExamine } from "../src/game/actions/actor/examine";
import { buildGiveTool, parseGive } from "../src/game/actions/actor/give";
import { buildLootTool, parseLoot } from "../src/game/actions/actor/loot";
import { buildMoveTool, parseMove } from "../src/game/actions/actor/move";
import { buildPickupTool, parsePickup } from "../src/game/actions/actor/pickup";
import { buildSayTool, parseSay } from "../src/game/actions/actor/say";
import { buildStealTool, parseSteal } from "../src/game/actions/actor/steal";
import { buildStrikeTool, parseStrike } from "../src/game/actions/actor/strike";
import { buildTeleportTool, parseTeleport } from "../src/game/actions/actor/teleport";
import { buildUnequipTool, parseUnequip } from "../src/game/actions/actor/unequip";
import { buildUseTool, parseUse } from "../src/game/actions/actor/use";
import { buildWaitTool, parseWait } from "../src/game/actions/actor/wait";
import { buildWhisperTool, parseWhisper } from "../src/game/actions/actor/whisper";
import { assertActionAllowed } from "../src/game/actions/availability";
import {
  buildAddStatusEffectTool,
  parseAddStatusEffect,
} from "../src/game/actions/stage/add-status-effect";
import { buildOpenPassageTool, parseOpenPassage } from "../src/game/actions/stage/open-passage";
import { buildNotifyStageTool, parseNotifyStage } from "../src/game/actions/world/notify-stage";
import {
  describeSelf,
  describeSelfDetail,
  describeStats,
} from "../src/game/agents/actor-turn/tools";
import { formatForm } from "../src/game/agents/appearance/form";
import {
  describeEquipment,
  describeItemDetailLine,
  describeItemIndexObserved,
  describeItems,
  describeOwnItemIndex,
} from "../src/game/item-state/describe";
import { toItemState } from "../src/game/item-state/project";
import { itemSeqOf, signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing/refs";
import { itemsWithTrigger } from "../src/game/kernel/affixes";
import { toStatusEffect } from "../src/game/kernel/status-effects";
import { describeStageZones, stageItemNames } from "../src/game/stage-state/zones";

describe("action authorization", () => {
  it("权限报错直接写实体的名字", () => {
    expect(() => assertActionAllowed([], "strike", "测试角色")).toThrow(
      "测试角色不能使用动作: strike",
    );
  });
});

describe("action tools", () => {
  it("每类动作都是独立工具，参数即它的全部输入", () => {
    const targets = [signatureSeqOf(2)];
    const stageRefs = [{ stageSeq: stageSeqOf(2), displayLabel: "断钟中殿" }];
    const items = [{ seq: itemSeqOf(1), name: "裂齿短刃" }];

    expect(buildSayTool(targets).function.name).toBe("say");
    expect(buildSayTool(targets).function.parameters.required).toEqual([
      "targetSignatureSeq",
      "message",
      "tags",
    ]);
    expect(buildWhisperTool(targets).function.name).toBe("whisper");
    expect(buildAnnounceTool().function.parameters.required).toEqual(["message", "tags"]);
    expect(buildCallTool().function.parameters.required).toEqual([
      "targetActorName",
      "message",
      "tags",
    ]);
    for (const tool of [
      buildSayTool(targets),
      buildWhisperTool(targets),
      buildAnnounceTool(),
      buildCallTool(),
    ]) {
      const properties = tool.function.parameters.properties as Record<
        string,
        { type?: string; items?: { type?: string }; description?: string }
      >;
      expect(properties.tags).toMatchObject({ type: "array", items: { type: "string" } });
      expect(properties.tags?.description).toContain("自由");
      expect(properties.tags?.description).toContain("空数组");
    }
    expect(buildMoveTool([], stageRefs).function.parameters.required).toEqual([
      "fromGateKey",
      "targetStageSeq",
    ]);
    const moveTool = buildMoveTool(
      [
        {
          gateKey: "latch",
          gateName: "门闩",
          targetStageSeq: stageSeqOf(2),
          displayLabel: "断钟中殿",
        },
      ],
      stageRefs,
    );
    expect(moveTool.function.parameters.properties).toMatchObject({
      fromGateKey: { enum: ["latch"] },
    });
    expect(buildTeleportTool().function.parameters.required).toEqual(["targetStageName"]);
    expect(buildTeleportTool().function.parameters.properties).not.toMatchObject({
      targetStageName: { enum: expect.anything() },
    });
    expect(buildWaitTool().function.parameters.required).toEqual([]);
    expect(buildStrikeTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    // 横扫是列表入参：required 只有 targets，上限由武器给出的 maxTargets 写进形状。
    expect(buildCleaveTool(targets, 3).function.parameters.required).toEqual(["targets"]);
    const cleaveTargets = (maxTargets: number) =>
      (
        buildCleaveTool(targets, maxTargets).function.parameters.properties as Record<
          string,
          unknown
        >
      ).targets;
    expect(cleaveTargets(3)).toMatchObject({ type: "array", minItems: 1, maxItems: 3 });
    expect(cleaveTargets(2)).toMatchObject({ maxItems: 2 });
    expect(buildBrawlTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    expect(buildStealTool(targets).function.parameters.required).toEqual([
      "targetSignatureSeq",
      "itemSeq",
    ]);
    // 查看随身道具只有一个目标参数，对象是谁由参数名说明。
    expect(buildExamineTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    // 搜刮的 itemSeqs 是可选的：不传就是搬空尸体。
    expect(buildLootTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    expect(buildGiveTool(targets, items).function.parameters.required).toEqual([
      "targetSignatureSeq",
      "itemSeq",
    ]);
    expect(buildGiveTool(targets, items).function.parameters.properties).toMatchObject({
      itemSeq: { enum: [1] },
    });
    expect(buildPickupTool().function.parameters.required).toEqual(["itemSeq"]);
    expect(
      buildPickupTool([{ seq: itemSeqOf(7), name: "测试火把" }]).function.parameters.properties,
    ).toMatchObject({
      itemSeq: { enum: [7] },
    });
    const stage1 = stageSeqOf(1);
    const useTool = buildUseTool(items, targets, stage1);
    expect(useTool.function.parameters.required).toEqual(["itemSeq"]);
    expect(
      (useTool.function.parameters.properties as Record<string, unknown>).targetStageSeq,
    ).toMatchObject({ type: "integer", enum: [1] });
    const useItemProp = (useTool.function.parameters.properties as Record<string, unknown>)
      .itemSeq as { enum?: number[]; description?: string };
    expect(useItemProp).toMatchObject({ enum: [1] });
    expect(useItemProp.description).toContain("裂齿短刃（道具序号 1）");
    // 兜底的命令式换装：按道具序号寻址，槽位由大类推出，所以工具里只有道具序号。
    const worn = [{ seq: itemSeqOf(2), name: "测试装备" }];
    expect(buildEquipTool(items).function.parameters.required).toEqual(["itemSeqs"]);
    expect(buildUnequipTool(worn).function.parameters.required).toEqual(["itemSeqs"]);
    expect(Object.keys(buildEquipTool(items).function.parameters.properties ?? {})).toEqual([
      "itemSeqs",
    ]);
    expect(Object.keys(buildUnequipTool(worn).function.parameters.properties ?? {})).toEqual([
      "itemSeqs",
    ]);

    // 每个工具的参数就是它自己的输入，没有中间层字段。
    const strikeProps = Object.keys(buildStrikeTool(targets).function.parameters.properties ?? {});
    expect(strikeProps).toEqual(["targetSignatureSeq"]);
    expect(Object.keys(buildBrawlTool(targets).function.parameters.properties ?? {})).toEqual([
      "targetSignatureSeq",
    ]);
    const useProps = Object.keys(useTool.function.parameters.properties ?? {});
    expect(useProps).toEqual(["itemSeq", "targetSignatureSeq", "targetStageSeq"]);
    const sceneryUse = buildUseTool(items, targets, stage1, [{ seq: itemSeqOf(9), name: "木门" }]);
    expect(sceneryUse.function.parameters.properties).toMatchObject({
      targetItemSeq: { enum: [9] },
    });
    expect(
      parseUse({
        itemSeq: itemSeqOf(1),
        targetStageSeq: stage1,
        targetItemSeq: 9,
      }),
    ).toEqual({
      kind: "use",
      itemSeq: itemSeqOf(1),
      targetStageSeq: stage1,
      targetItemSeq: 9,
    });
    expect(() => parseUse({ itemSeq: itemSeqOf(1), targetItemSeq: 9 })).toThrow("targetStageSeq");
    // 换装的工具只有一个参数：一串道具序号，槽位由大类推出，不摆一个能填错的字段。
    expect(Object.keys(buildEquipTool(items).function.parameters.properties ?? {})).toEqual([
      "itemSeqs",
    ]);
  });
});

describe("use candidates", () => {
  const useAffixes = (affixKind: string) => {
    if (affixKind === "damage") {
      return {
        use: [
          {
            key: "deal-damage",
            name: "造成伤害",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
      };
    }
    if (affixKind === "observe") {
      return {
        use: [
          {
            key: "use-affix",
            name: "使用",
            content: "使用道具",
            ops: [
              {
                kind: "observe" as const,
                template: [
                  { ref: "source" as const },
                  { text: "使用了" },
                  { ref: "item" as const },
                ],
              },
            ],
          },
        ],
      };
    }
    return {};
  };
  const item = (name: string, kind: "weapon" | "special" | "material", affixKind: string) =>
    toItemState({
      id: name,
      seq: 1,
      name,
      look: `${name} 的外观`,
      kind,
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
      affixes: useAffixes(affixKind),
      actions: [],
    });

  it("按触发词缀取候选：在不在槽里无关", () => {
    const candidates = itemsWithTrigger(
      [
        item("裂齿短刃", "weapon", "damage"),
        item("测试钥匙", "special", "observe"),
        item("碎骨", "material", "none"),
      ],
      "use",
    );
    expect(candidates.map((candidate) => candidate.name)).toEqual(["裂齿短刃", "测试钥匙"]);
    // 名单与触发同源：换个触发不需要再写一份取名单的代码。
    expect(itemsWithTrigger([item("裂齿短刃", "weapon", "damage")], "fit")).toEqual([]);
  });
});

describe("action parsers", () => {
  const seq2 = signatureSeqOf(2);
  const seq3 = signatureSeqOf(3);

  it("只检查形状，产出平铺动作", () => {
    expect(parseSay({ targetSignatureSeq: seq2, message: "钟声？" })).toEqual({
      kind: "say",
      targetSignatureSeq: seq2,
      message: "钟声？",
    });
    expect(parseWhisper({ targetSignatureSeq: seq2, message: "别回头。" })).toMatchObject({
      kind: "whisper",
    });
    expect(parseAnnounce({ message: "灰里有人。" })).toEqual({
      kind: "announce",
      message: "灰里有人。",
    });
    expect(
      parseCall({
        targetActorName: "缄默抄经人",
        message: "钟声还在吗？",
      }),
    ).toEqual({
      kind: "call",
      targetActorName: "缄默抄经人",
      message: "钟声还在吗？",
    });
    expect(
      parseSay({
        targetSignatureSeq: seq2,
        message: "钟声？",
        tags: [" 盘问 ", "盘问", "  "],
      }),
    ).toEqual({
      kind: "say",
      targetSignatureSeq: seq2,
      message: "钟声？",
      tags: ["盘问"],
    });
    expect(parseAnnounce({ message: "灰里有人。", tags: [] })).toEqual({
      kind: "announce",
      message: "灰里有人。",
      tags: [],
    });
    expect(
      parseCall({ targetActorName: "缄默抄经人", message: "钟声还在吗？", tags: ["试探"] }),
    ).toEqual({
      kind: "call",
      targetActorName: "缄默抄经人",
      message: "钟声还在吗？",
      tags: ["试探"],
    });
    expect(parseMove({ fromGateKey: "latch", targetStageSeq: stageSeqOf(2) })).toEqual({
      kind: "move",
      targetStageSeq: stageSeqOf(2),
      fromGateKey: "latch",
    });
    // 模型工具要求出口；解析器仍接受内部计划省略，由解析期按唯一通道补。
    expect(parseMove({ targetStageSeq: stageSeqOf(2) })).toEqual({
      kind: "move",
      targetStageSeq: stageSeqOf(2),
    });
    expect(parseTeleport({ targetStageName: " 断钟中殿 " })).toEqual({
      kind: "teleport",
      targetStageName: "断钟中殿",
    });
    expect(() => parseTeleport({ targetStageName: "  " })).toThrow("targetStageName");
    expect(parseWait()).toEqual({ kind: "wait" });
    // strike 接收可选来源 itemSeq；旧的 itemName 不参与解析。
    expect(parseStrike({ targetSignatureSeq: seq2, itemName: "裂齿短刃" })).toEqual({
      kind: "strike",
      targetSignatureSeq: seq2,
    });
    expect(parseStrike({ targetSignatureSeq: seq2, itemSeq: 4 })).toEqual({
      kind: "strike",
      targetSignatureSeq: seq2,
      itemSeq: 4,
    });
    // 肉搏同样只接收目标：身体不是道具，没有可指定的武器。
    expect(parseBrawl({ targetSignatureSeq: seq2, itemName: "裂齿短刃" })).toEqual({
      kind: "brawl",
      targetSignatureSeq: seq2,
    });
    // 横扫接收目标列表与可选来源；数量上限不在语法层，由选中道具的 maxTargets 在结算端复核。
    expect(parseCleave({ targets: [seq2, seq3] })).toEqual({
      kind: "cleave",
      targetSignatureSeqs: [seq2, seq3],
    });
    expect(parseCleave({ targets: [seq2, seq3], itemSeq: 4 })).toEqual({
      kind: "cleave",
      targetSignatureSeqs: [seq2, seq3],
      itemSeq: 4,
    });
    expect(() => parseCleave({ targets: [] })).toThrow(/targets/);
    expect(() => parseCleave({ targets: [seq2, "x"] })).toThrow(/targets/);
    expect(() => parseCleave({ targetSignatureSeq: seq2 })).toThrow(/targets/);
    // 命令式换装：道具序号逐个校验；同一批里两件进同一个槽由解析期之后的索引规则拒。
    expect(parseEquip({ itemSeqs: [itemSeqOf(4), itemSeqOf(5)] })).toEqual({
      kind: "equip",
      itemSeqs: [itemSeqOf(4), itemSeqOf(5)],
    });
    expect(() => parseEquip({ itemSeqs: [] })).toThrow("equip 的 itemSeqs 不能为空");
    expect(() => parseEquip({})).toThrow("equip 的 itemSeqs 必须是道具序号数组");
    expect(() => parseEquip({ itemSeqs: [4, 4] })).toThrow("不能重复");
    expect(parseUnequip({ slots: ["armor"] })).toEqual({ kind: "unequip", slots: ["armor"] });
    // 两种寻址可以混着给：同一个槽说两遍只是同一件事。
    expect(parseUnequip({ itemSeqs: [itemSeqOf(4)], slots: ["weapon", "weapon"] })).toEqual({
      kind: "unequip",
      itemSeqs: [itemSeqOf(4)],
      slots: ["weapon"],
    });
    expect(() => parseUnequip({})).toThrow("unequip 需要道具序号或槽位");
    expect(() => parseUnequip({ slots: ["head"] })).toThrow("未知的装备槽位");
    expect(parseSteal({ targetSignatureSeq: seq2, itemSeq: itemSeqOf(11) })).toEqual({
      kind: "steal",
      targetSignatureSeq: seq2,
      itemSeq: itemSeqOf(11),
    });
    expect(parseExamine({ targetSignatureSeq: seq2 })).toEqual({
      kind: "examine",
      targetSignatureSeq: seq2,
    });
    expect(() => parseExamine({ targetSignatureSeq: "  " })).toThrow(/targetSignatureSeq/);
    expect(parseLoot({ targetSignatureSeq: seq2 })).toEqual({
      kind: "loot",
      targetSignatureSeq: seq2,
    });
    expect(() => parseLoot({})).toThrow(/targetSignatureSeq/);
    expect(parseGive({ targetSignatureSeq: seq2, itemSeq: itemSeqOf(11) })).toEqual({
      kind: "give",
      targetSignatureSeq: seq2,
      itemSeq: itemSeqOf(11),
    });
    expect(parsePickup({ itemSeq: itemSeqOf(11) })).toEqual({
      kind: "pickup",
      itemSeq: itemSeqOf(11),
    });
    expect(
      parseUse({
        itemSeq: itemSeqOf(11),
        targetStageSeq: 1,
        targetItemSeq: 9,
      }),
    ).toEqual({
      kind: "use",
      itemSeq: itemSeqOf(11),
      targetStageSeq: stageSeqOf(1),
      targetItemSeq: 9,
    });
  });

  it("拒绝缺参数或参数冲突的调用", () => {
    expect(() => parseSay({ targetSignatureSeq: " ", message: "喂" })).toThrow(
      "targetSignatureSeq",
    );
    expect(() => parseSay({ targetSignatureSeq: seq2, message: "  " })).toThrow("message");
    expect(() => parseSay({ targetSignatureSeq: seq2, message: "喂", tags: "盘问" })).toThrow(
      "tags",
    );
    expect(() => parseSay({ targetSignatureSeq: seq2, message: "喂", tags: ["盘问", 1] })).toThrow(
      "tags",
    );
    expect(() => parseMove({ targetStageSeq: 0 })).toThrow("targetStageSeq");
    expect(() => parseStrike({ targetSignatureSeq: "  " })).toThrow("targetSignatureSeq");
    expect(() => parseBrawl({ targetSignatureSeq: "  " })).toThrow("targetSignatureSeq");
    expect(() => parseSteal({ targetSignatureSeq: seq2 })).toThrow("itemSeq");
    expect(() => parsePickup({})).toThrow("itemSeq");
    expect(() => parseUse({ itemSeq: 11 })).toThrow("targetSignatureSeq 或 targetStageSeq");
    expect(() => parseUse({ itemSeq: 11, targetSignatureSeq: seq2, targetStageSeq: 1 })).toThrow(
      "二选一",
    );
    expect(() => parseUse({ itemSeq: 11, targetStageSeq: "测试舞台" })).toThrow("targetStageSeq");
    // 具体是否为当前舞台布景由 resolveUse 校验；parseUse 只负责形状。
    expect(parseUse({ itemSeq: 11, targetStageSeq: 1, targetItemSeq: 9 })).toEqual({
      kind: "use",
      itemSeq: itemSeqOf(11),
      targetStageSeq: stageSeqOf(1),
      targetItemSeq: 9,
    });
  });
});

describe("stage and world action tools", () => {
  it("add_status_effect 按同舞台角色 key 指认目标", () => {
    const tool = buildAddStatusEffectTool({ targetActorKeys: ["lantern-monk"] });
    expect(tool.function.parameters.required).toEqual([
      "targetActorKey",
      "statusEffectKey",
      "statusEffectName",
      "statusEffectContent",
      "statusEffectDuration",
    ]);
    expect(
      (tool.function.parameters.properties as Record<string, unknown>).targetActorKey,
    ).toMatchObject({ type: "string", enum: ["lantern-monk"] });
    expect(tool.function.parameters.properties).not.toHaveProperty("targetActorName");

    const statusEffect = {
      statusEffectKey: "ash",
      statusEffectName: "灰烬",
      statusEffectContent: "灰落下来。",
      statusEffectDuration: 2,
    };
    expect(parseAddStatusEffect({ targetActorKey: " lantern-monk ", ...statusEffect })).toEqual({
      kind: "add_status_effect",
      targetActorKey: "lantern-monk",
      statusEffect: { key: "ash", name: "灰烬", content: "灰落下来。", duration: 2 },
    });
    expect(() => parseAddStatusEffect({ targetActorName: "提灯修士", ...statusEffect })).toThrow(
      "targetActorKey",
    );
  });

  it("open_passage 按舞台序号指认相邻舞台", () => {
    const tool = buildOpenPassageTool([stageSeqOf(3)]);
    expect(tool.function.parameters.required).toEqual(["targetStageSeq"]);
    expect(
      (tool.function.parameters.properties as Record<string, unknown>).targetStageSeq,
    ).toMatchObject({ type: "integer", enum: [3] });
    expect(tool.function.parameters.properties).not.toHaveProperty("targetStageName");
    expect(parseOpenPassage({ targetStageSeq: 3 })).toEqual({
      kind: "open_passage",
      targetStageSeq: stageSeqOf(3),
    });
    expect(() => parseOpenPassage({ targetStageName: "测试舞台" })).toThrow("targetStageSeq");
  });

  it("notify_stage 需要舞台序号与内容", () => {
    const tool = buildNotifyStageTool([stageSeqOf(2)]);
    expect(tool.function.parameters.required).toEqual(["stageSeq", "content"]);
    expect((tool.function.parameters.properties as Record<string, unknown>).stageSeq).toMatchObject(
      { type: "integer", enum: [2] },
    );
    expect(tool.function.parameters.properties).not.toHaveProperty("stageName");
    expect(parseNotifyStage({ stageSeq: 2, content: "门开了。" })).toEqual({
      kind: "notify_stage",
      stageSeq: stageSeqOf(2),
      content: "门开了。",
    });
    expect(() => parseNotifyStage({ stageName: "灰烬门廊", content: "门开了。" })).toThrow(
      /stageSeq/,
    );
    expect(() => parseNotifyStage({ stageSeq: 2, content: "  " })).toThrow(/content/);
  });
});

describe("read-only descriptions", () => {
  it("renders own stats and items", () => {
    const actor = {
      id: "actor-1",
      seq: 1,
      key: "ember-keeper",
      name: "守烬人",
      profile: "拾荒者",
      appearance: { id: "appearance-1", text: "披着旧斗篷。" },
      conditions: null,
      signature: {
        id: "signature-1",
        seq: 2,
        form: formatForm("人类", "瘦削，手腕有旧绳痕。"),
      },
      hp: 12,
      concealed: false,
      stats: { maxHp: 12, strength: 3, wisdom: 2, agility: 4, damage: 0, block: 0 },
      isDefaultPlayerActor: false,
      equipment: { weapon: 2 },
      statusEffects: [],
      knowledgeAccess: [],
      actions: ["say", "whisper", "announce", "move", "wait", "give", "pickup"] as const,
      droppedItems: [],
      items: [
        {
          id: "item-1",
          seq: 2,
          key: "cracked-blade",
          name: "裂齿短刃",
          look: "刃口崩了三处。",
          kind: "weapon" as const,
          count: 1,
          maxTargets: 1,
          stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 3, block: 0 },
          affixes: {
            strike: [
              {
                key: "sawtooth",
                name: "裂齿",
                content: "造成 {{actor.damage}} 点伤害",
                ops: [
                  { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
                ],
              },
            ],
          },
          actions: ["strike" as const],
          components: [],
        },
        {
          id: "item-3",
          seq: 4,
          key: "old-bone-whistle",
          name: "旧骨哨",
          look: "磨得发亮。",
          kind: "special" as const,
          count: 1,
          maxTargets: 1,
          stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
          affixes: {
            use: [
              {
                key: "blow",
                name: "吹响",
                content: "哨声传得很远。",
                ops: [
                  {
                    kind: "observe" as const,
                    template: [{ ref: "source" as const }, { text: "吹响了它。" }],
                  },
                ],
              },
            ],
          },
          actions: [],
          components: [],
        },
      ],
    };

    expect(describeStats(actor)).toContain("HP：12/12");
    // 面板与结算同口径：伤害 = 力量现算 3 + 武器终值 3；本体与装备格挡都是 0。
    expect(describeStats(actor)).toContain("力量：3");
    expect(describeStats(actor)).toContain("敏捷：4");
    expect(describeStats(actor)).toContain("伤害：6");
    expect(describeStats(actor)).toContain("格挡：0");
    // 面板只展示中文属性名，不出现旧的英文键。
    expect(describeStats(actor)).not.toContain("damage：");
    expect(describeStats(actor)).not.toContain("block：");
    expect(describeStats(actor)).toContain("状态：存活");
    // 大类写中文名：模型读的与界面读的是同一套词表。
    expect(describeItems(actor)).toContain(
      "裂齿短刃（道具序号 2，武器，count 1，已穿戴）：外观：刃口崩了三处。",
    );
    // 道具数值同样用中文名，不再出现 damage / block。
    expect(describeItems(actor)).toContain("伤害 3");
    expect(describeItems(actor)).not.toContain("damage ");
    // 动作写中文名与机制摘要，不把内部 kind 甩给 actor。
    expect(describeItems(actor)).toContain("已可用：挥击——用提供挥击的装备攻击同舞台目标");
    expect(describeItems(actor)).not.toContain("提供 strike");
    // 观察投影不露词缀文本。
    expect(describeItems(actor)).not.toContain("[吹响]");
    expect(describeItems({ items: [], equipment: {} })).toBe("道具：无");
    expect(describeEquipment(actor)).toContain("武器：裂齿短刃（道具序号 2）");
    expect(describeSelf(actor)).toContain("外观：披着旧斗篷。");
    expect(describeSelf(actor)).toContain("裂齿短刃（道具序号 2，武器，count 1，已穿戴）");
    expect(describeSelf(actor)).toContain("武器：裂齿短刃（道具序号 2）");
    // 自身索引只列名字类与借出动作标签；描述、读数与词缀文本在细节里。
    expect(describeSelf(actor)).toContain("旧骨哨（道具序号 4，特殊道具，count 1）：携带可用 使用");
    expect(describeSelf(actor)).not.toContain("伤害 3");
    expect(describeSelf(actor)).not.toContain("已可用：挥击");
    expect(describeSelf(actor)).not.toContain("外观：刃口崩了三处。");
    expect(describeSelf(actor)).not.toContain("[裂齿]");
    expect(describeSelf(actor, undefined, ["items"])).toBe(
      "道具：\n- 裂齿短刃（道具序号 2，武器，count 1，已穿戴）：已可用 挥击\n- 旧骨哨（道具序号 4，特殊道具，count 1）：携带可用 使用",
    );
    const selfDetail = describeSelfDetail(actor, {
      itemSeqs: [itemSeqOf(2)],
      statusEffectNames: [],
    });
    expect(selfDetail).toContain("- 裂齿短刃（道具序号 2，武器，count 1，已穿戴）");
    expect(selfDetail).toContain("外观：刃口崩了三处。");
    expect(selfDetail).toContain("伤害 3");
    expect(selfDetail).not.toContain("格挡 0");
    expect(selfDetail).toContain("已可用：挥击");
    expect(selfDetail).toContain("- [裂齿]造成 6 点伤害");
    // 细节给道具自己的词缀，不重复动作表里的通用说明。
    expect(selfDetail).not.toContain("用提供挥击的装备攻击同舞台目标");
    // 未穿戴时写「装备后可用」；占位符按动用这件道具时的读数渲染。
    const unwornBlade = describeSelfDetail(
      { ...actor, equipment: {} },
      { itemSeqs: [itemSeqOf(2)], statusEffectNames: [] },
    );
    expect(unwornBlade).toContain("装备后可用：挥击");
    expect(unwornBlade).toContain("- [裂齿]造成 6 点伤害");
    const whistleDetail = describeSelfDetail(actor, {
      itemSeqs: [itemSeqOf(4)],
      statusEffectNames: [],
    });
    expect(whistleDetail).toContain("携带可用：使用");
    expect(whistleDetail).toContain("- [吹响]哨声传得很远。");

    // 状态效果：数值计进力量，面板只列名字与文本，不重复算第二遍。
    const hungry = {
      ...actor,
      statusEffects: [
        toStatusEffect({
          key: "hunger",
          name: "饥饿",
          content: "力气被抽走。",
          stats: { strength: -1 },
        }),
      ],
    };
    expect(describeStats(hungry)).toContain("力量：2");
    expect(describeStats(hungry)).toContain("伤害：5");
    // 数值面板只列读数；效果名与时长在自身索引，展开说明在自身细节。
    expect(describeStats(hungry)).not.toContain("状态效果");
    expect(describeSelf(hungry)).toContain("状态效果：饥饿（永久）");
    expect(describeSelf(hungry)).not.toContain("力气被抽走");
    expect(describeSelfDetail(hungry, { itemSeqs: [], statusEffectNames: ["饥饿"] })).toContain(
      "- [饥饿]力气被抽走。（永久｜属性调整：力量 -1）",
    );
    expect(() =>
      describeSelfDetail(hungry, { itemSeqs: [], statusEffectNames: ["不存在"] }),
    ).toThrow("你没有这个状态效果");

    // 组合树不进入文本投影：清单里只有道具本身的标签与读数。
    const items = {
      ...actor,
      items: [
        ...actor.items,
        {
          id: "item-2",
          seq: 3,
          key: "ash-bone",
          name: "灰烬骨片",
          look: "碎得只剩边角。",
          kind: "material" as const,
          count: 2,
          maxTargets: 1,
          stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
          affixes: {},
          actions: [],
          components: [
            {
              key: "ash-flake",
              name: "灰烬薄片",
              look: "薄得像纸。",
              kind: "material" as const,
              count: 1,
              components: [],
            },
          ],
        },
      ],
    };
    expect(describeItems(items)).toContain("灰烬骨片（道具序号 3，材料，count 2）");
    expect(describeItems(items)).not.toContain("灰烬薄片");
    expect(describeItems(items)).not.toContain("源自");
  });

  it("explains what an item's actions do, including unequipped and held capabilities", () => {
    const blade = toItemState({
      id: "item-1",
      seq: 1,
      key: "cleave-blade",
      name: "双锋长刃",
      look: "刃脊开了一道血槽。",
      kind: "weapon",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 4, block: 0 },
      maxTargets: 2,
      actions: ["strike", "cleave"],
      affixes: {
        strike: [{ key: "s", name: "劈", content: "造成伤害" }],
        cleave: [{ key: "c", name: "扫", content: "造成伤害" }],
      },
    });
    const whistle = toItemState({
      id: "item-2",
      seq: 2,
      key: "bone-whistle",
      name: "骨哨",
      look: "磨得发亮。",
      kind: "special",
      count: 1,
      affixes: {
        use: [{ key: "blow", name: "吹响", content: "哨声传得很远。" }],
      },
    });
    const text = describeItems({ items: [blade, whistle], equipment: {} });
    // 没穿戴的武器写「装备后可用」，横扫带上武器自己的上限。
    expect(text).toContain(
      "装备后可用：挥击——用提供挥击的装备攻击同舞台目标；横扫——用提供横扫的装备同时攻击同舞台的多个目标，一次最多 2 个目标",
    );
    // 声明了 use 词缀的道具借出 `use`，不靠 item.actions 里的裸 key。
    expect(text).toContain("携带即可用：使用——用自己的道具作用于角色、当前舞台或布景");
    expect(text).not.toContain("提供 ");
    // 穿上后换成「已可用」。
    expect(describeItems({ items: [blade], equipment: { weapon: 1 } })).toContain(
      "已可用：挥击——用提供挥击的装备攻击同舞台目标；",
    );

    // 自身索引只有名字类；完整行（外观、描述、读数、可用动作）在细节投影里。
    const own = describeOwnItemIndex({
      items: [{ ...blade, description: "刃上有暗槽。" }],
      equipment: {},
    });
    expect(own).toBe("道具：\n- 双锋长刃（道具序号 1，武器，count 1）：装备后可用 挥击、横扫");
    expect(own).not.toContain("描述：刃上有暗槽。");
    expect(describeOwnItemIndex({ items: [blade], equipment: { weapon: 1 } })).toContain(
      "已可用 挥击、横扫",
    );
    const detail = describeItemDetailLine({ ...blade, description: "刃上有暗槽。" }, false);
    expect(detail).toContain("描述：刃上有暗槽。");
    expect(detail).toContain("装备后可用：挥击");
    expect(detail).toContain("外观：刃脊开了一道血槽。");
    const observed = describeItemIndexObserved(whistle);
    expect(observed).toBe("骨哨（道具序号 2，特殊道具）");
    expect(describeItemIndexObserved(whistle, { count: true })).toBe(
      "骨哨（道具序号 2，特殊道具，count 1）",
    );
  });
});

describe("stage zones", () => {
  it("把道具渲染在区域下面，并给出可拾取名", () => {
    const torch = toItemState({
      id: "item-1",
      seq: 7,
      key: "torch",
      name: "测试火把",
      look: "一支测试火把，火头缠着干毛。",
      description: "点燃后火焰会顺着木柄爬。",
      kind: "weapon",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 8, block: 0 },
    });
    const zones = [
      {
        id: "zone-1",
        key: "corner",
        name: "墙角",
        situation: "墙角落着一层新灰。",
        items: [torch],
      },
      { id: "zone-2", key: "lock", name: "锁孔", items: [] },
    ];

    const text = describeStageZones(zones);
    expect(text).toContain("- 墙角（key：corner）\n  现状：墙角落着一层新灰。");
    expect(text).toContain(
      "  - 测试火把（道具序号 7，武器）：外观：一支测试火把，火头缠着干毛。｜描述：点燃后火焰会顺着木柄爬。（伤害 8，格挡 0）",
    );
    expect(text).toContain("- 锁孔（key：lock）");
    expect(stageItemNames({ zones })).toEqual(["测试火把"]);

    // 索引层只留名字类与指认。
    const index = describeStageZones(zones, { items: "index" });
    expect(index).toContain("  - 测试火把（道具序号 7，武器）");
    expect(index).not.toContain("外观：一支测试火把");
    expect(index).not.toContain("伤害 8");
    expect(index).not.toContain("点燃后火焰会顺着木柄爬");
  });
});

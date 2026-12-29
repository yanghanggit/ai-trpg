import { describe, expect, it } from "vitest";
import { assertActionAllowed } from "../src/game/actions";
import { buildAnnounceTool, parseAnnounce } from "../src/game/actions/announce";
import { buildBrawlTool, parseBrawl } from "../src/game/actions/brawl";
import { buildCallTool, parseCall } from "../src/game/actions/call";
import { buildCleaveTool, parseCleave } from "../src/game/actions/cleave";
import { buildEquipTool, parseEquip } from "../src/game/actions/equip";
import { buildGiveTool, parseGive } from "../src/game/actions/give";
import { buildInspectTool, parseInspect } from "../src/game/actions/inspect";
import { buildLootTool, parseLoot } from "../src/game/actions/loot";
import { buildMoveTool, parseMove } from "../src/game/actions/move";
import { buildPickupTool, parsePickup } from "../src/game/actions/pickup";
import { buildSayTool, parseSay } from "../src/game/actions/say";
import { buildStealTool, parseSteal } from "../src/game/actions/steal";
import { buildStrikeTool, parseStrike } from "../src/game/actions/strike";
import { buildTeleportTool, parseTeleport } from "../src/game/actions/teleport";
import { buildUnequipTool, parseUnequip } from "../src/game/actions/unequip";
import { buildUseTool, parseUse } from "../src/game/actions/use";
import { buildWaitTool, parseWait } from "../src/game/actions/wait";
import { buildWhisperTool, parseWhisper } from "../src/game/actions/whisper";
import { describeSelf, describeStats } from "../src/game/agents/actor-turn/tools";
import { formatForm } from "../src/game/agents/appearance/form";
import {
  buildApplyStatusEffectTool,
  buildOpenPassageTool,
  parseApplyStatusEffect,
  parseOpenPassage,
} from "../src/game/agents/stage-turn/tools";
import { buildNotifyStageTool, parseNotifyStage } from "../src/game/agents/world-turn/tools";
import { describeEquipment, describeItems } from "../src/game/item-state/describe";
import { toItemState } from "../src/game/item-state/project";
import { itemSeqOf, signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing/refs";
import { itemsWithTrigger } from "../src/game/kernel/affixes";
import { toStatusEffect } from "../src/game/kernel/status-effects";
import { describeStageAnchors, stageItemNames } from "../src/game/stage-state/anchors";

describe("action authorization", () => {
  it("权限报错直接写实体的名字", () => {
    expect(() => assertActionAllowed([], "strike", "奥德里克")).toThrow(
      "奥德里克不能使用动作: strike",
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
    // 查看行囊只有一个目标参数，对象是谁由参数名说明。
    expect(buildInspectTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    // 搜刮的 itemSeqs 是可选的：不传就是搬空尸体。
    expect(buildLootTool(targets).function.parameters.required).toEqual(["targetSignatureSeq"]);
    expect(buildGiveTool(targets, items).function.parameters.required).toEqual([
      "targetSignatureSeq",
      "itemSeq",
    ]);
    expect(buildGiveTool(targets, items).function.parameters.properties).toMatchObject({
      itemSeq: { enum: [1] },
    });
    expect(buildPickupTool().function.parameters.required).toEqual(["targetAnchorKey", "itemSeq"]);
    expect(
      buildPickupTool(["corner"], [{ seq: itemSeqOf(7), name: "松脂火把" }]).function.parameters
        .properties,
    ).toMatchObject({
      targetAnchorKey: { enum: ["corner"] },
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
    const worn = [{ seq: itemSeqOf(2), name: "铁锹" }];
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
    const anchoredUse = buildUseTool(items, targets, stage1, ["latch"]);
    expect(Object.keys(anchoredUse.function.parameters.properties ?? {})).toEqual([
      "itemSeq",
      "targetSignatureSeq",
      "targetStageSeq",
      "targetAnchorKey",
    ]);
    const anchoredProps = anchoredUse.function.parameters.properties as Record<
      string,
      { enum?: unknown[] }
    >;
    expect(anchoredProps.targetAnchorKey).toMatchObject({ enum: ["latch"] });
    expect(anchoredProps.targetStageSeq).toMatchObject({ enum: [1] });
    const sceneryUse = buildUseTool(
      items,
      targets,
      stage1,
      ["latch"],
      [{ seq: itemSeqOf(9), name: "木门" }],
    );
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
    expect(() =>
      parseUse({
        itemSeq: itemSeqOf(1),
        targetStageSeq: stage1,
        targetAnchorKey: "latch",
        targetItemSeq: 9,
      }),
    ).toThrow("二选一");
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
        item("闸门钥匙", "special", "observe"),
        item("碎骨", "material", "none"),
      ],
      "use",
    );
    expect(candidates.map((candidate) => candidate.name)).toEqual(["裂齿短刃", "闸门钥匙"]);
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
    // strike 不再接收道具名：武器由 weapon 槽决定。
    expect(parseStrike({ targetSignatureSeq: seq2, itemName: "裂齿短刃" })).toEqual({
      kind: "strike",
      targetSignatureSeq: seq2,
    });
    // 肉搏同样只接收目标：身体不是道具，没有可指定的武器。
    expect(parseBrawl({ targetSignatureSeq: seq2, itemName: "裂齿短刃" })).toEqual({
      kind: "brawl",
      targetSignatureSeq: seq2,
    });
    // 横扫接收目标列表；数量上限不在语法层，由武器的 maxTargets 在结算端复核。
    expect(parseCleave({ targets: [seq2, seq3] })).toEqual({
      kind: "cleave",
      targetSignatureSeqs: [seq2, seq3],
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
    expect(parseInspect({ targetSignatureSeq: seq2 })).toEqual({
      kind: "inspect",
      targetSignatureSeq: seq2,
    });
    expect(() => parseInspect({ targetSignatureSeq: "  " })).toThrow(/targetSignatureSeq/);
    expect(parseLoot({ targetSignatureSeq: seq2 })).toEqual({
      kind: "loot",
      targetSignatureSeq: seq2,
    });
    expect(parseLoot({ targetSignatureSeq: seq2, itemSeqs: [itemSeqOf(11)] })).toEqual({
      kind: "loot",
      targetSignatureSeq: seq2,
      itemSeqs: [itemSeqOf(11)],
    });
    // 空列表与省略等价：都是搜刮全部。
    expect(parseLoot({ targetSignatureSeq: seq2, itemSeqs: [] })).toEqual({
      kind: "loot",
      targetSignatureSeq: seq2,
    });
    expect(() => parseLoot({ itemSeqs: [11] })).toThrow(/targetSignatureSeq/);
    expect(() => parseLoot({ targetSignatureSeq: seq2, itemSeqs: [11, 11] })).toThrow(/不能重复/);
    expect(parseGive({ targetSignatureSeq: seq2, itemSeq: itemSeqOf(11) })).toEqual({
      kind: "give",
      targetSignatureSeq: seq2,
      itemSeq: itemSeqOf(11),
    });
    expect(parsePickup({ targetAnchorKey: "corner", itemSeq: itemSeqOf(11) })).toEqual({
      kind: "pickup",
      targetAnchorKey: "corner",
      itemSeq: itemSeqOf(11),
    });
    expect(
      parseUse({
        itemSeq: itemSeqOf(11),
        targetStageSeq: 1,
        targetAnchorKey: "lock",
      }),
    ).toEqual({
      kind: "use",
      itemSeq: itemSeqOf(11),
      targetStageSeq: stageSeqOf(1),
      targetAnchorKey: "lock",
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
    expect(() =>
      parseUse({ itemSeq: 11, targetSignatureSeq: seq2, targetAnchorKey: "lock" }),
    ).toThrow("targetAnchorKey");
    expect(() => parseStrike({ targetSignatureSeq: "  " })).toThrow("targetSignatureSeq");
    expect(() => parseBrawl({ targetSignatureSeq: "  " })).toThrow("targetSignatureSeq");
    expect(() => parseSteal({ targetSignatureSeq: seq2 })).toThrow("itemSeq");
    expect(() => parsePickup({ itemSeq: 11 })).toThrow("targetAnchorKey");
    expect(() => parsePickup({ targetAnchorKey: "corner" })).toThrow("itemSeq");
    expect(() => parseUse({ itemSeq: 11 })).toThrow("targetSignatureSeq 或 targetStageSeq");
    expect(() => parseUse({ itemSeq: 11, targetSignatureSeq: seq2, targetStageSeq: 1 })).toThrow(
      "二选一",
    );
    expect(() => parseUse({ itemSeq: 11, targetStageSeq: "铁闸门" })).toThrow("targetStageSeq");
    // 具体是否为当前舞台锚点由 resolveUse 校验；parseUse 只负责形状。
    expect(parseUse({ itemSeq: 11, targetStageSeq: 1, targetAnchorKey: "lock" })).toEqual({
      kind: "use",
      itemSeq: itemSeqOf(11),
      targetStageSeq: stageSeqOf(1),
      targetAnchorKey: "lock",
    });
  });
});

describe("stage and world action tools", () => {
  it("apply_status_effect 按同舞台角色 key 指认目标", () => {
    const tool = buildApplyStatusEffectTool({ targetActorKeys: ["lantern-monk"] });
    expect(tool.function.parameters.required).toEqual([
      "targetActorKey",
      "effectKey",
      "effectName",
      "effectContent",
      "effectDuration",
    ]);
    expect(
      (tool.function.parameters.properties as Record<string, unknown>).targetActorKey,
    ).toMatchObject({ type: "string", enum: ["lantern-monk"] });
    expect(tool.function.parameters.properties).not.toHaveProperty("targetActorName");

    const effect = {
      effectKey: "ash",
      effectName: "灰烬",
      effectContent: "灰落下来。",
      effectDuration: 2,
    };
    expect(parseApplyStatusEffect({ targetActorKey: " lantern-monk ", ...effect })).toEqual({
      kind: "apply_status_effect",
      targetActorKey: "lantern-monk",
      effect: { key: "ash", name: "灰烬", content: "灰落下来。", duration: 2 },
    });
    expect(() => parseApplyStatusEffect({ targetActorName: "提灯修士", ...effect })).toThrow(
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
    expect(() => parseOpenPassage({ targetStageName: "钟窖" })).toThrow("targetStageSeq");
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
      dropBagItems: [],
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
        },
      ],
    };

    expect(describeStats(actor)).toContain("HP：12/12");
    // 面板与结算同口径：伤害 = 力量现算 3 + 武器终值 3，格挡只来自装备（这里没穿护甲）。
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
    expect(describeItems({ items: [], equipment: {} })).toBe("道具：无");
    expect(describeEquipment(actor)).toContain("武器：裂齿短刃");
    expect(describeSelf(actor)).toContain("外观：披着旧斗篷。");
    expect(describeSelf(actor)).toContain("裂齿短刃");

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
    expect(describeStats(hungry)).toContain("状态效果：[饥饿]力气被抽走。");
    // 没有效果时不写空行，避免面板多一行「无」。
    expect(describeStats(actor)).not.toContain("状态效果");

    // 材料多带一个来源；其它大类不展示这个字段。
    const bag = {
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
          source: "提灯修士",
          count: 2,
          maxTargets: 1,
          stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 },
          affixes: {},
          actions: [],
        },
      ],
    };
    expect(describeItems(bag)).toContain("灰烬骨片（道具序号 3，材料，count 2，源自 提灯修士）");
    expect(describeItems(bag)).not.toContain("裂齿短刃（道具序号 2，武器，count 1，源自");
  });
});

describe("stage anchors", () => {
  it("把道具渲染在锚点下面，并给出可拾取名", () => {
    const torch = toItemState({
      id: "item-1",
      seq: 7,
      key: "torch",
      name: "松脂火把",
      look: "一支浸透松脂的火把，火头缠着干毛。",
      description: "点燃后火焰会顺着松脂爬满木柄。",
      kind: "weapon",
      count: 1,
      stats: { maxHp: 0, strength: 0, wisdom: 0, agility: 0, damage: 8, block: 0 },
    });
    const anchors = [
      {
        id: "anchor-1",
        seq: 1,
        key: "corner",
        name: "墙角",
        look: "炉门旁的墙角。",
        situation: "墙角落着一层新灰。",
        items: [torch],
      },
      { id: "anchor-2", seq: 2, key: "lock", name: "锁孔", look: "门板中央的铜锁孔。", items: [] },
    ];

    const text = describeStageAnchors(anchors);
    expect(text).toContain(
      "- 墙角（key：corner）\n  外观：炉门旁的墙角。\n  现状：墙角落着一层新灰。",
    );
    expect(text).toContain(
      "  - 松脂火把（道具序号 7，武器）：外观：一支浸透松脂的火把，火头缠着干毛。｜描述：点燃后火焰会顺着松脂爬满木柄。",
    );
    expect(text).toContain("- 锁孔（key：lock）\n  外观：门板中央的铜锁孔。");
    expect(stageItemNames({ anchors })).toEqual(["松脂火把"]);
  });
});

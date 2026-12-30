import { describe, expect, it } from "vitest";
import { buildAffixPrompt } from "../src/game/agents/affixes/prompt";
import type { AffixStaticEntry } from "../src/game/kernel/affixes";

const STATS = { maxHp: 10, strength: 4, wisdom: 2, agility: 3, damage: 5, block: 1 };

function entry(overrides: Partial<AffixStaticEntry> = {}): AffixStaticEntry {
  return {
    targetActorId: "lantern-monk",
    lines: ["[裂齿]崩口撕开皮肉，造成 9 点伤害"],
    hasDamage: true,
    hit: true,
    intendedDamage: 9,
    mitigatedDamage: 6,
    dealtDamage: 6,
    targetDied: false,
    alreadyDead: false,
    ...overrides,
  };
}

function promptWith(staticEntry?: AffixStaticEntry, defaultFeedback = "刀锋磕在骨头上。") {
  return buildAffixPrompt({
    actorName: "守烬人",
    actorStats: STATS,
    itemName: "裂齿短刃",
    itemLook: "窄刃，刀口缺了两处。",
    itemStats: STATS,
    trigger: "strike",
    affixes: [{ key: "sawtooth", name: "裂齿", content: "崩口撕开皮肉，造成 9 点伤害" }],
    defaultFeedback,
    ...(staticEntry === undefined ? {} : { staticResult: { entries: [staticEntry] } }),
    ...(staticEntry?.targetActorId
      ? { targets: [{ name: "提灯修士", key: "lantern-monk", staticEntry }] }
      : {}),
    terminalToolName: "submit_affix",
    stageName: "灰烬门廊",
  });
}

describe("affix static injection", () => {
  it("按目标注入静态文本、减防前后值、实际扣血与归零，不改动作反馈", () => {
    const prompt = promptWith(entry(), "刀锋磕在骨头上，灰烬散开。");

    expect(prompt).toContain("- [裂齿]崩口撕开皮肉，造成 9 点伤害");
    expect(prompt).toContain("静态伤害结果见目标行（各目标分别减防）");
    expect(prompt).toContain("静态实际造成伤害：6，HP 归零：否（减防前 9，减防后 6）");
    expect(prompt).toContain("## 动作结果\n刀锋磕在骨头上，灰烬散开。");
  });

  it("无目标触发只给静态行与是否造成伤害，不编造目标事实", () => {
    const prompt = buildAffixPrompt({
      actorName: "测试角色",
      actorStats: STATS,
      itemName: "测试道具",
      itemLook: "一只骨制短哨。",
      itemStats: STATS,
      trigger: "use",
      affixes: [{ key: "blow", name: "吹响", content: "吹响测试道具" }],
      defaultFeedback: "你在测试道具耳边吹响。",
      staticResult: {
        entries: [
          {
            lines: ["[吹响]吹响测试道具"],
            hasDamage: false,
            hit: false,
            intendedDamage: 0,
            mitigatedDamage: 0,
            dealtDamage: 0,
            targetDied: false,
            alreadyDead: false,
          },
        ],
      },
      terminalToolName: "submit_affix",
      stageName: "测试舞台",
    });

    expect(prompt).toContain("- [吹响]吹响测试道具");
    expect(prompt).toContain("静态词缀没有造成伤害");
    expect(prompt).toContain("## 目标\n无角色目标");
    expect(prompt).not.toContain("静态实际造成伤害");
  });

  it("已倒下的目标只说明静态前已倒，不显示 0 伤害与未归零", () => {
    const prompt = promptWith(
      entry({
        intendedDamage: 9,
        mitigatedDamage: 6,
        dealtDamage: 0,
        targetDied: false,
        alreadyDead: true,
      }),
    );

    expect(prompt).toContain("静态结算前目标已倒下");
    expect(prompt).not.toContain("静态实际造成伤害");
  });
});

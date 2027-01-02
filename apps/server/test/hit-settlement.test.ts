import { RulePluginError } from "@ai-trpg/engine/plugins/registry";
import type { Stats } from "@ai-trpg/engine/stats";
import { describe, expect, it } from "vitest";
import { settleAdditionalHitDamage, settleHit } from "../src/game/hit-settlement/settle";
import type { HitActorSnapshot, HitItemSnapshot } from "../src/game/hit-settlement/types";
import { resolveRuleSnapshot } from "../src/game/values/rule-snapshot";

const BASE: Stats = { maxHp: 10, strength: 0, wisdom: 0, agility: 0, damage: 0, block: 0 };

function snapshot(
  role: "initiator" | "affected",
  facts: { damage?: number; block?: number; hp?: number; deathDeclared?: boolean },
): HitActorSnapshot {
  return {
    role,
    actorId: role,
    name: role,
    stats: { ...BASE, damage: facts.damage ?? 0, block: facts.block ?? 0 },
    hp: facts.hp ?? 10,
    concealed: false,
    deathDeclared: facts.deathDeclared ?? false,
  };
}

function item(affixes: HitItemSnapshot["affixes"]): HitItemSnapshot {
  return { seq: 1, name: "短刃", stats: { ...BASE, damage: 3 }, affixes };
}

const STRIKE = item({
  strike: [
    {
      key: "edge",
      name: "锋",
      content: "造成 {{actor.damage}} 点伤害",
      ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
    },
  ],
});

describe("settleHit", () => {
  it("肉搏只减一次目标格挡，并按剩余生命截断实际值", () => {
    const outcome = settleHit({
      action: "brawl",
      initiator: snapshot("initiator", { damage: 10 }),
      affected: snapshot("affected", { block: 3, hp: 4 }),
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.intended).toBe(10);
    expect(outcome.mitigated).toBe(7);
    expect(outcome.actual).toBe(4);
    expect(outcome.effects).toEqual([
      { kind: "damage", role: "affected", actorId: "affected", hpDelta: -7 },
    ]);
  });

  it("格挡不低于伤害时减到 0，不出负伤害", () => {
    const outcome = settleHit({
      action: "brawl",
      initiator: snapshot("initiator", { damage: 3 }),
      affected: snapshot("affected", { block: 8 }),
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.mitigated).toBe(0);
    expect(outcome.actual).toBe(0);
  });

  it("词缀伤害按快照 damage 求和，不再回库", () => {
    const outcome = settleHit({
      action: "strike",
      initiator: snapshot("initiator", { damage: 9 }),
      affected: snapshot("affected", { block: 2 }),
      item: STRIKE,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.intended).toBe(9);
    expect(outcome.mitigated).toBe(7);
    expect(outcome.rendered).toEqual(["[锋]造成 9 点伤害"]);
  });

  it("命中由触发语义决定：武器动作恒命中，use 只在有伤害 op 时命中", () => {
    const observe = {
      kind: "observe" as const,
      template: [{ ref: "source" as const }, { text: "留下痕迹。" }],
    };
    const strikeWithoutDamage = settleHit({
      action: "strike",
      initiator: snapshot("initiator", {}),
      affected: snapshot("affected", {}),
      item: item({ strike: [{ key: "mark", name: "标记", content: "划过", ops: [observe] }] }),
      rules: resolveRuleSnapshot(),
      ambush: false,
    });
    expect(strikeWithoutDamage.hit).toBe(true);
    const observeUse = settleHit({
      action: "use",
      initiator: snapshot("initiator", {}),
      item: item({ use: [{ key: "blow", name: "吹响", content: "哨声", ops: [observe] }] }),
      rules: resolveRuleSnapshot(),
      ambush: false,
    });
    expect(observeUse.hit).toBe(false);
    const damagingUse = settleHit({
      action: "use",
      initiator: snapshot("initiator", { damage: 4 }),
      affected: snapshot("affected", { block: 1 }),
      item: item({
        use: [
          {
            key: "thrust",
            name: "刺击",
            content: "造成伤害",
            ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
          },
        ],
      }),
      rules: resolveRuleSnapshot(),
      ambush: false,
    });
    expect(damagingUse.hit).toBe(true);
  });

  it("尸体空转：没有伤害效果，但保留一次命中", () => {
    const outcome = settleHit({
      action: "strike",
      initiator: snapshot("initiator", { damage: 9 }),
      affected: snapshot("affected", { block: 0, hp: 0 }),
      item: STRIKE,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.hit).toBe(true);
    expect(outcome.affectedWasDead).toBe(true);
    expect(outcome.actual).toBe(0);
    expect(outcome.effects).toEqual([]);
  });

  it("吸血按实际伤害派生，死亡已收尾的发起者不获得治疗", () => {
    const rules = resolveRuleSnapshot({ params: { lifestealRate: 0.5 } });
    const living = settleHit({
      action: "brawl",
      initiator: snapshot("initiator", { damage: 10 }),
      affected: snapshot("affected", { block: 0, hp: 7 }),
      rules,
      ambush: false,
    });
    expect(living.actual).toBe(7);
    expect(living.effects[1]).toEqual({
      kind: "heal",
      role: "initiator",
      actorId: "initiator",
      hpDelta: 3,
    });

    const finalized = settleHit({
      action: "brawl",
      initiator: snapshot("initiator", { damage: 10, deathDeclared: true }),
      affected: snapshot("affected", { block: 0 }),
      rules,
      ambush: false,
    });
    expect(finalized.effects.some((effect) => effect.kind === "heal")).toBe(false);
  });

  it("伏击条件只认动作事实", () => {
    const ambushAffix = item({
      strike: [
        {
          key: "ambush",
          name: "伏",
          content: "自暗处",
          ops: [{ kind: "damage", plugin: "affix-ambush-item-damage", version: 1, params: {} }],
        },
      ],
    });
    const hidden = settleHit({
      action: "strike",
      initiator: snapshot("initiator", {}),
      affected: snapshot("affected", {}),
      item: ambushAffix,
      rules: resolveRuleSnapshot(),
      ambush: true,
    });
    const open = settleHit({
      action: "strike",
      initiator: snapshot("initiator", {}),
      affected: snapshot("affected", {}),
      item: ambushAffix,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(hidden.intended).toBe(3);
    expect(open.intended).toBe(0);
  });

  it("同一静态词缀的观察后写覆盖前写，并按 visibility 归一受众", () => {
    const observed = item({
      use: [
        {
          key: "mark",
          name: "标记",
          content: "留下标记",
          ops: [
            { kind: "observe", template: [{ text: "旧标记" }], visibility: "stage" },
            {
              kind: "observe",
              template: [{ ref: "target" }, { text: "上的新标记" }],
              visibility: "target",
            },
          ],
        },
      ],
    });
    const outcome = settleHit({
      action: "use",
      initiator: snapshot("initiator", {}),
      affected: snapshot("affected", {}),
      item: observed,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.templatedObservations).toEqual([
      {
        affixName: "标记",
        template: [{ ref: "target" }, { text: "上的新标记" }],
        audience: "private",
      },
    ]);
  });

  it("affix.damage 只读词缀局部 stats，不混入角色或道具属性", () => {
    const local = item({
      strike: [
        {
          key: "local",
          name: "局",
          content: "造成 {{affix.damage}} 点伤害",
          stats: { damage: 4 },
          ops: [{ kind: "damage", plugin: "affix-local-damage", version: 1, params: {} }],
        },
      ],
    });
    const outcome = settleHit({
      action: "strike",
      initiator: snapshot("initiator", { damage: 9 }),
      affected: snapshot("affected", { block: 0 }),
      item: local,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.intended).toBe(4);
    expect(outcome.rendered).toEqual(["[局]造成 4 点伤害"]);
  });

  it("affix-item-damage 读道具终值并按 factor 缩放", () => {
    const itemAffix = item({
      strike: [
        {
          key: "item",
          name: "器",
          content: "造成 {{item.damage}} 点伤害",
          ops: [
            {
              kind: "damage",
              plugin: "affix-item-damage",
              version: 1,
              params: { factor: 2 },
            },
          ],
        },
      ],
    });
    const outcome = settleHit({
      action: "strike",
      initiator: snapshot("initiator", { damage: 9 }),
      affected: snapshot("affected", { block: 0 }),
      item: itemAffix,
      rules: resolveRuleSnapshot(),
      ambush: false,
    });

    expect(outcome.intended).toBe(6);
  });

  it("未知插件或非法参数在结算时报 RulePluginError", () => {
    const unknown = item({
      strike: [
        {
          key: "unknown",
          name: "未知",
          content: "未知插件",
          ops: [{ kind: "damage", plugin: "missing", version: 1, params: {} }],
        },
      ],
    });
    const invalidParams = item({
      strike: [
        {
          key: "bad-params",
          name: "参数错",
          content: "固定伤害",
          ops: [
            {
              kind: "damage",
              plugin: "affix-flat-damage",
              version: 1,
              params: { damageAmount: 1.5 },
            },
          ],
        },
      ],
    });
    for (const candidate of [unknown, invalidParams]) {
      expect(() =>
        settleHit({
          action: "strike",
          initiator: snapshot("initiator", { damage: 9 }),
          affected: snapshot("affected", { block: 0 }),
          item: candidate,
          rules: resolveRuleSnapshot(),
          ambush: false,
        }),
      ).toThrow(RulePluginError);
    }
  });

  it("推理端追加的伤害同样只在这里减一次防", () => {
    const outcome = settleAdditionalHitDamage({
      initiator: snapshot("initiator", { damage: 9 }),
      affected: snapshot("affected", { block: 4 }),
      rawDamage: 7,
      rules: resolveRuleSnapshot(),
    });

    expect(outcome.intended).toBe(7);
    expect(outcome.mitigated).toBe(3);
    expect(outcome.effects[0]).toMatchObject({ kind: "damage", hpDelta: -3 });
  });
});

describe("resolveRuleSnapshot", () => {
  it("默认关闭吸血，覆盖只影响本次快照", () => {
    expect(resolveRuleSnapshot().params.lifestealRate).toBe(0);
    expect(resolveRuleSnapshot({ params: { lifestealRate: 0.5 } }).params.lifestealRate).toBe(0.5);
    expect(
      resolveRuleSnapshot({
        switches: {
          strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
        },
      }).switches,
    ).toMatchObject({
      strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
      turnOrder: { plugin: "agility-order", version: 1, params: { enabled: true } },
    });
    expect(() =>
      resolveRuleSnapshot({
        switches: { strengthDamage: { plugin: "missing", version: 1, params: {} } },
      }),
    ).toThrow(RulePluginError);
  });
});

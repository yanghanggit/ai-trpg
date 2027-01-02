import { describe, expect, it } from "vitest";
import { CONTENT_PACKS } from "../seeds";
import type { ContentPack } from "../src/content-pack";
import { DECLARED_ACTION_KINDS, SLOT_ACTION_KINDS } from "../src/game/actions/catalog";
import { auditEntityIdentities } from "../src/game/entity-identity/collisions";
import { collectWorldIdentityEntries } from "../src/game/entity-identity/content";
import { parseWorldContent } from "../src/game/world-definition";
import { knowledgeFacts } from "../src/rag/facts";

/**
 * 内容包契约：与具体剧本无关的结构约束，对仓库里每一个剧本都跑一遍。
 *
 * 新剧本只要在 `seeds/index.ts` 注册就会自动进入这份检查，不需要再补一份用例。
 * 剧本的剧情、数值与文风会随内容改动，不在测试里断言；验收按随附 md 人工推演。
 */
const packs = Object.entries(CONTENT_PACKS);

describe.each(packs)("content pack %s", (name, pack) => {
  const world = parseWorldContent(pack.world);
  const items = [
    ...world.actors.flatMap((actor) => actor.items),
    ...world.stages.flatMap((stage) => (stage.zones ?? []).flatMap((zone) => zone.items ?? [])),
  ];

  it("is named <family>:<content key>", () => {
    const [family, key, ...rest] = name.split(":");
    expect(rest).toHaveLength(0);
    expect(family).toBeTruthy();
    expect(key).toBe(world.key);
  });

  it("versions content under its own content key", () => {
    const prefix = `${world.key}.v`;
    expect(world.contentVersion.startsWith(prefix)).toBe(true);
    expect(world.contentVersion.slice(prefix.length)).toMatch(/^\d+$/);
  });

  it("renders every function prompt from the same world premise and global rules", () => {
    const source = `## 世界前提\n\n${world.worldPremise}\n\n## 全局规则\n\n${world.globalRules}\n\n## 本职能`;
    for (const prompt of Object.values(world.functionPrompts)) {
      expect(prompt).toContain(source);
    }
  });

  it("keeps names collision-free across entities", () => {
    const audit = auditEntityIdentities(collectWorldIdentityEntries(world));
    expect(audit.collisions).toEqual([]);
  });

  it("keeps every knowledge access tag reachable", () => {
    const facts = knowledgeFacts(pack.knowledge);
    const actorTags = new Set(world.actors.flatMap((actor) => actor.knowledgeAccess ?? []));
    const documentTags = new Set(facts.flatMap((fact) => fact.access));
    // 文档门槛没有 actor 持有 = 永远读不到；actor 标签没有文档使用 = 拼错或死标签。
    for (const tag of documentTags) {
      expect(actorTags.has(tag)).toBe(true);
    }
    for (const tag of actorTags) {
      expect(documentTags.has(tag)).toBe(true);
    }
  });

  it("keeps personal knowledge bound to actors and owner-only", () => {
    const personal = (pack as ContentPack).personalKnowledge ?? {};
    for (const [actorKey, base] of Object.entries(personal)) {
      expect(world.actors.some((candidate) => candidate.key === actorKey)).toBe(true);
      const facts = knowledgeFacts(base);
      expect(facts.length).toBeGreaterThan(0);
      expect(facts.every((fact) => fact.access.length === 0)).toBe(true);
    }
  });

  it("keeps speech examples bound to actors with unique non-empty text", () => {
    const speechExamples = (pack as ContentPack).speechExamples ?? {};
    for (const [actorKey, examples] of Object.entries(speechExamples)) {
      expect(world.actors.some((candidate) => candidate.key === actorKey)).toBe(true);
      const texts = examples.map((example) => example.text.trim());
      expect(texts.every((text) => text.length > 0)).toBe(true);
      expect(new Set(texts).size).toBe(texts.length);
      for (const example of examples) {
        expect(example.actions === undefined || example.actions.length > 0).toBe(true);
      }
    }
  });

  it("keeps slot actions on weapons, never on actors", () => {
    for (const item of items) {
      for (const kind of item.actions ?? []) {
        // `use` / `fit` 由对应词缀派生，写进动作清单会让「能不能用」出现两个出处。
        expect(SLOT_ACTION_KINDS).toContain(kind);
      }
      if ((item.actions ?? []).length > 0) {
        expect(item.kind).toBe("weapon");
      }
    }
    for (const actor of world.actors) {
      for (const kind of actor.actions) {
        expect(DECLARED_ACTION_KINDS).toContain(kind);
      }
    }
  });

  it("declares a matching affix trigger for every granted weapon action", () => {
    for (const item of items) {
      for (const kind of item.actions ?? []) {
        expect(item.affixes?.[kind]?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the cleave target cap inside the weapon and above one", () => {
    for (const item of items) {
      if (item.actions?.includes("cleave")) {
        expect(item.maxTargets).toBeGreaterThanOrEqual(2);
      } else {
        // 没有横扫的武器不该写多目标上限：strike 永远是单体。
        expect(item.maxTargets ?? 1).toBe(1);
      }
    }
  });

  it("points every equipped slot at an item the actor actually owns", () => {
    for (const actor of world.actors) {
      for (const key of Object.values(actor.equipment ?? {})) {
        expect(actor.items.some((item) => item.key === key)).toBe(true);
      }
    }
  });
});

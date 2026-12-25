import { describe, expect, it } from "vitest";
import {
  auditEntityNames,
  type NameEntry,
  type NameEntryKind,
  normalizeEntityName,
} from "../src/game/name-integrity";

function entry(kind: NameEntryKind, name: string, scope: string, definitionKey: string): NameEntry {
  return {
    kind,
    name,
    normalizedName: normalizeEntityName(name),
    scope,
    definitionKey,
    path: ["test", kind, name],
  };
}

describe("name integrity", () => {
  it("normalizes with NFKC and trim only", () => {
    expect(normalizeEntityName("  打击  ")).toBe("打击");
    expect(normalizeEntityName("ＡＢＣ")).toBe("ABC");
    expect(normalizeEntityName("abc")).toBe("abc");
  });

  it("rejects two different global definitions with the same name", () => {
    const audit = auditEntityNames([
      entry("stage", "灰烬门廊", "global", "stage:gate"),
      entry("actor", "灰烬门廊", "global", "actor:keeper"),
    ]);
    expect(audit.collisions).toHaveLength(1);
    expect(audit.collisions[0]?.reason).toBe("global");
  });

  it("allows one status definition to appear on several actors", () => {
    const audit = auditEntityNames([
      entry("statusEffect", "淋湿", "global", "status:drenched"),
      entry("statusEffect", "淋湿", "global", "status:drenched"),
    ]);
    expect(audit.collisions).toEqual([]);
    expect(audit.allowed[0]?.reason).toBe("same-definition");
  });

  it("rejects two status definitions with the same name", () => {
    const audit = auditEntityNames([
      entry("statusEffect", "淋湿", "global", "status:drenched"),
      entry("statusEffect", "淋湿", "global", "status:soaked"),
    ]);
    expect(audit.collisions[0]?.reason).toBe("global");
  });

  it("allows one item definition to appear in several scopes", () => {
    const audit = auditEntityNames([
      entry("item", "测试火把", "item:stage:gate:anchor:latch", "item:torch-latch"),
      entry("item", "测试火把", "item:stage:gate:anchor:niche", "item:torch-latch"),
    ]);
    expect(audit.collisions).toEqual([]);
    expect(audit.allowed[0]?.reason).toBe("same-definition");
  });

  it("rejects different items with the same name", () => {
    const audit = auditEntityNames([
      entry("item", "测试火把", "item:stage:gate:anchor:latch", "item:torch-latch"),
      entry("item", "测试火把", "item:stage:gate:anchor:niche", "item:torch-niche"),
    ]);
    expect(audit.collisions[0]?.reason).toBe("global");
  });

  it("rejects an item name that shadows a global name", () => {
    const audit = auditEntityNames([
      entry("actor", "守烬人", "global", "actor:keeper"),
      entry("item", "守烬人", "item:actor:keeper", "item:shadow"),
    ]);
    expect(audit.collisions[0]?.reason).toBe("item-vs-global");
  });
});

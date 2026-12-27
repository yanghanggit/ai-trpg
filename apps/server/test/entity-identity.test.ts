import { describe, expect, it } from "vitest";
import { auditEntityIdentities } from "../src/game/entity-identity/collisions";
import { normalizeEntityName } from "../src/game/entity-identity/normalize";
import type { IdentityEntry, IdentityKind } from "../src/game/entity-identity/types";

function entry(kind: IdentityKind, key: string, name: string): IdentityEntry {
  return {
    kind,
    key,
    name,
    normalizedName: normalizeEntityName(name),
    path: ["test", kind, name],
  };
}

describe("entity identity", () => {
  it("normalizes with NFKC and trim only", () => {
    expect(normalizeEntityName("  打击  ")).toBe("打击");
    expect(normalizeEntityName("ＡＢＣ")).toBe("ABC");
    expect(normalizeEntityName("abc")).toBe("abc");
  });

  it("rejects two same-kind definitions with the same name", () => {
    const audit = auditEntityIdentities([
      entry("actor", "keeper", "守烬人"),
      entry("actor", "other-keeper", "守烬人"),
    ]);
    expect(audit.collisions).toHaveLength(1);
    expect(audit.collisions[0]?.reason).toBe("name");
  });

  it("allows the same name across different kinds", () => {
    const audit = auditEntityIdentities([
      entry("stage", "gate", "守烬人"),
      entry("actor", "keeper", "守烬人"),
    ]);
    expect(audit.collisions).toEqual([]);
  });

  it("allows one status definition to appear on several actors", () => {
    const audit = auditEntityIdentities([
      entry("statusEffect", "drenched", "淋湿"),
      entry("statusEffect", "drenched", "淋湿"),
    ]);
    expect(audit.collisions).toEqual([]);
    expect(audit.allowed[0]?.reason).toBe("same-definition");
  });

  it("rejects two status definitions with the same name", () => {
    const audit = auditEntityIdentities([
      entry("statusEffect", "drenched", "淋湿"),
      entry("statusEffect", "soaked", "淋湿"),
    ]);
    expect(audit.collisions[0]?.reason).toBe("name");
  });

  it("rejects the same key carrying two different names", () => {
    const audit = auditEntityIdentities([
      entry("statusEffect", "drenched", "淋湿"),
      entry("statusEffect", "drenched", "干渴"),
    ]);
    expect(audit.collisions[0]?.reason).toBe("key");
  });
});

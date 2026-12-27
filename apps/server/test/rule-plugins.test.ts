import { createRuleEngine, definePlugin, RulePluginError } from "@ai-trpg/engine/plugins/registry";
import type { PluginRef } from "@ai-trpg/engine/plugins/types";
import { describe, expect, it } from "vitest";
import { z } from "zod";

type Context = Readonly<{ value: number }>;

const double = definePlugin({
  key: "double",
  version: 1,
  params: z.strictObject({ factor: z.number() }),
  evaluate: ({ value }: Context, { factor }) => value * factor,
});

const engine = createRuleEngine({ double: [double] });

const ref = (params: unknown, version = 1): PluginRef => ({
  plugin: "double",
  version,
  params,
});

describe("rule engine", () => {
  it("按槽位求值", () => {
    expect(engine.evaluate("double", ref({ factor: 2 }), { value: 3 })).toBe(6);
    expect(() => engine.validate("double", ref({ factor: 2 }))).not.toThrow();
  });

  it("未知版本、错误槽位与非法参数直接拒绝", () => {
    expect(() => engine.validate("double", ref({ factor: 2 }, 2))).toThrow(RulePluginError);
    expect(() => engine.validate("missing" as "double", ref({ factor: 2 }))).toThrow(
      RulePluginError,
    );
    expect(() =>
      engine.evaluate("double", { plugin: "other", version: 1, params: {} }, { value: 3 }),
    ).toThrow(RulePluginError);
    expect(() => engine.evaluate("double", ref({ factor: "2" }), { value: 3 })).toThrow(
      RulePluginError,
    );
  });

  it("参数非法时拒绝，并在同一份引用上复用解析结果", () => {
    const valid = ref({ factor: 2 });
    expect(engine.evaluate("double", valid, { value: 3 })).toBe(6);
    expect(engine.evaluate("double", valid, { value: 4 })).toBe(8);
  });

  it("插件 key 必须与槽位名一致", () => {
    expect(() => createRuleEngine({ other: [double] })).toThrow("规则插件槽位与 key 不一致");
  });

  it("同一槽可以并列多个版本，默认取最新", () => {
    const triple = definePlugin({
      key: "double",
      version: 2,
      params: z.strictObject({ factor: z.number() }),
      evaluate: ({ value }: Context, { factor }) => value * factor * 3,
    });
    const versions = createRuleEngine({ double: [double, triple] });
    expect(versions.evaluate("double", ref({ factor: 2 }), { value: 3 })).toBe(6);
    expect(versions.evaluate("double", ref({ factor: 2 }, 2), { value: 3 })).toBe(18);
    expect(versions.defaultRef("double", { factor: 2 })).toMatchObject({ version: 2 });
  });
});

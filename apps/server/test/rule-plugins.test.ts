import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GameError } from "../src/game/errors";
import { createPluginRegistry, definePlugin, type PluginRef } from "../src/game/rule-plugins";

type Context = Readonly<{ value: number }>;

const double = definePlugin({
  key: "double",
  version: 1,
  params: z.strictObject({ factor: z.number() }),
  evaluate: ({ value }: Context, { factor }) => value * factor,
});

const registry = createPluginRegistry<Context, number>([double]);

const ref = (params: unknown, version = 1): PluginRef => ({
  plugin: "double",
  version,
  params,
});

describe("rule plugins", () => {
  it("按 plugin + version 求值", () => {
    expect(registry.evaluate(ref({ factor: 2 }), { value: 3 })).toBe(6);
    expect(() => registry.validate(ref({ factor: 2 }))).not.toThrow();
  });

  it("未知插件与未知版本直接拒绝", () => {
    expect(() => registry.validate({ plugin: "missing", version: 1, params: {} })).toThrow(
      GameError,
    );
    expect(() => registry.evaluate(ref({ factor: 2 }, 2), { value: 3 })).toThrow(GameError);
  });

  it("参数非法时拒绝，并在同一份引用上复用解析结果", () => {
    expect(() => registry.evaluate(ref({ factor: "2" }), { value: 3 })).toThrow(GameError);
    const valid = ref({ factor: 2 });
    expect(registry.evaluate(valid, { value: 3 })).toBe(6);
    expect(registry.evaluate(valid, { value: 4 })).toBe(8);
  });

  it("同一 key + version 不允许重复注册", () => {
    expect(() => createPluginRegistry<Context, number>([double, double])).toThrow(
      "规则插件重复注册",
    );
  });
});

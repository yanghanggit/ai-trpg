import type { z } from "zod";
import { describeError, GameError } from "../errors";
import type { Plugin, PluginRef } from "./types";

type RegisteredPlugin<Context, Result> = Readonly<{
  key: string;
  version: number;
  paramSchema: z.ZodType<unknown>;
  evaluate: (context: Context, params: unknown) => Result;
}>;

/** 把带具体参数类型的插件收成注册表可存的形状。 */
export function definePlugin<Context, Params, Result>(
  plugin: Plugin<Context, Params, Result>,
): RegisteredPlugin<Context, Result> {
  return {
    key: plugin.key,
    version: plugin.version,
    paramSchema: plugin.params,
    evaluate: (context, params) => plugin.evaluate(context, params as Params),
  };
}

export type PluginRegistry<Context, Result> = Readonly<{
  evaluate: (ref: PluginRef, context: Context) => Result;
  validate: (ref: PluginRef) => void;
}>;

/** 按 `plugin@version` 找实现；同一份引用只解析一次参数。 */
export function createPluginRegistry<Context, Result>(
  plugins: readonly RegisteredPlugin<Context, Result>[],
): PluginRegistry<Context, Result> {
  const byKey = new Map<string, RegisteredPlugin<Context, Result>>();
  for (const plugin of plugins) {
    const key = `${plugin.key}@${plugin.version}`;
    if (byKey.has(key)) {
      throw new Error(`规则插件重复注册: ${key}`);
    }
    byKey.set(key, plugin);
  }

  const compiled = new WeakMap<PluginRef, (context: Context) => Result>();

  const compiledOf = (ref: PluginRef): ((context: Context) => Result) => {
    const cached = compiled.get(ref);
    if (cached) {
      return cached;
    }
    const key = `${ref.plugin}@${ref.version}`;
    const plugin = byKey.get(key);
    if (!plugin) {
      throw new GameError("invalid_state", `未知规则插件: ${key}`);
    }
    let params: unknown;
    try {
      params = plugin.paramSchema.parse(ref.params);
    } catch (error) {
      throw new GameError("invalid_state", `规则插件参数无效: ${key}: ${describeError(error)}`);
    }
    const evaluate = (context: Context): Result => plugin.evaluate(context, params);
    compiled.set(ref, evaluate);
    return evaluate;
  };

  return {
    evaluate: (ref, context) => compiledOf(ref)(context),
    validate: (ref) => {
      compiledOf(ref);
    },
  };
}

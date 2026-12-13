import type { z } from "zod";

/**
 * 规则引用；`params` 在进入引擎时校验。
 * 只存数据，不存函数：世界行、快照与投影都能原样序列化。
 */
export type PluginRef = Readonly<{
  plugin: string;
  version: number;
  params: unknown;
}>;

/** 一条规则插件的完整定义；`Context` 由调用槽决定，`Result` 是这条口径的产出。 */
export type Plugin<Context, Params, Result> = Readonly<{
  key: string;
  version: number;
  params: z.ZodType<Params>;
  evaluate: (context: Context, params: Params) => Result;
}>;

/** 收窄参数类型后的可注册形状；参数在求值前解析。 */
export type RegisteredPlugin<Context, Params, Result> = Readonly<{
  key: string;
  version: number;
  paramSchema: z.ZodType<Params>;
  evaluate: (context: Context, params: unknown) => Result;
}>;

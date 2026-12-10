import type { z } from "zod";

/** 定义在 `../kernel/plugin-ref`。 */
export type { PluginRef } from "../kernel/plugin-ref";

export type Plugin<Context, Params, Result> = Readonly<{
  key: string;
  version: number;
  params: z.ZodType<Params>;
  evaluate: (context: Context, params: Params) => Result;
}>;

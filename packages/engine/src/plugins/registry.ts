import { describeError } from "./errors";
import type { Plugin, PluginRef, RegisteredPlugin } from "./types";

/** 规则配置错误；HTTP/CLI 在边界处映射成自己的错误码。 */
export class RulePluginError extends Error {
  readonly code = "invalid_state";

  constructor(message: string) {
    super(message);
    this.name = "RulePluginError";
  }
}

/** 把带具体参数类型的插件收成注册表可存的形状。 */
export function definePlugin<Context, Params, Result>(
  plugin: Plugin<Context, Params, Result>,
): RegisteredPlugin<Context, Params, Result> {
  return {
    key: plugin.key,
    version: plugin.version,
    paramSchema: plugin.params,
    evaluate: (context, params) => plugin.evaluate(context, params as Params),
  };
}

// biome-ignore lint/suspicious/noExplicitAny: 插件表的类型擦除边界。
type AnyRegisteredPlugin = RegisteredPlugin<any, any, any>;

// biome-ignore lint/suspicious/noExplicitAny: 同上。
type ContextOf<P> = P extends RegisteredPlugin<infer Context, any, any> ? Context : never;
// biome-ignore lint/suspicious/noExplicitAny: 同上。
type ParamsOf<P> = P extends RegisteredPlugin<any, infer Params, any> ? Params : never;
// biome-ignore lint/suspicious/noExplicitAny: 同上。
type ResultOf<P> = P extends RegisteredPlugin<any, any, infer Result> ? Result : never;

export type RuleEngine<Plugins extends Record<string, readonly AnyRegisteredPlugin[]>> = Readonly<{
  /** 按槽位求值；槽位必须是 `Plugins` 的 key，引用必须指向该槽注册的某个版本。 */
  evaluate: <K extends keyof Plugins & string>(
    slot: K,
    ref: PluginRef,
    context: ContextOf<Plugins[K][number]>,
  ) => ResultOf<Plugins[K][number]>;
  /** 只校验引用：未知插件、版本与参数非法都在这里失败。 */
  validate: (slot: keyof Plugins & string, ref: PluginRef) => void;
  /** 用槽位的最新版本生成默认引用；参数同样先经过校验。 */
  defaultRef: <K extends keyof Plugins & string>(
    slot: K,
    params: ParamsOf<Plugins[K][number]>,
  ) => PluginRef;
}>;

/** 插件表：键是槽位名，必须与插件 `key` 一致；同槽可并列版本，末尾为默认。 */
export function createRuleEngine<
  const Plugins extends Record<string, readonly AnyRegisteredPlugin[]>,
>(plugins: Plugins): RuleEngine<Plugins> {
  const byKey = new Map<string, AnyRegisteredPlugin>();

  for (const [slot, versions] of Object.entries(plugins)) {
    if (versions.length === 0) {
      throw new Error(`规则插件槽位没有版本: ${slot}`);
    }
    for (const plugin of versions) {
      if (plugin.key !== slot) {
        throw new Error(`规则插件槽位与 key 不一致: ${slot} -> ${plugin.key}`);
      }
      const key = `${plugin.key}@${plugin.version}`;
      if (byKey.has(key)) {
        throw new Error(`规则插件重复注册: ${key}`);
      }
      byKey.set(key, plugin);
    }
  }

  const compiled = new WeakMap<PluginRef, { plugin: AnyRegisteredPlugin; params: unknown }>();

  const pluginOf = (slot: keyof Plugins & string, ref: PluginRef): AnyRegisteredPlugin => {
    const versions = plugins[slot];
    if (versions === undefined) {
      throw new RulePluginError(`未知规则槽: ${slot}`);
    }
    if (ref.plugin !== slot) {
      throw new RulePluginError(`规则引用 ${ref.plugin}@${ref.version} 与槽位 ${slot} 不一致`);
    }
    const registered = byKey.get(`${ref.plugin}@${ref.version}`);
    if (registered === undefined) {
      throw new RulePluginError(`未知规则插件: ${ref.plugin}@${ref.version}`);
    }
    return registered;
  };

  const paramsOf = (ref: PluginRef, plugin: AnyRegisteredPlugin): unknown => {
    const cached = compiled.get(ref);
    if (cached !== undefined) {
      if (cached.plugin !== plugin) {
        throw new RulePluginError(`同一份规则引用被用于不同插件: ${ref.plugin}@${ref.version}`);
      }
      return cached.params;
    }
    let params: unknown;
    try {
      params = plugin.paramSchema.parse(ref.params);
    } catch (error) {
      throw new RulePluginError(
        `规则插件参数无效: ${ref.plugin}@${ref.version}: ${describeError(error)}`,
      );
    }
    compiled.set(ref, { plugin, params });
    return params;
  };

  return {
    evaluate: (slot, ref, context) => {
      const plugin = pluginOf(slot, ref);
      const params = paramsOf(ref, plugin);
      return plugin.evaluate(context, params);
    },
    validate: (slot, ref) => {
      const plugin = pluginOf(slot, ref);
      paramsOf(ref, plugin);
    },
    defaultRef: (slot, params) => {
      const versions = plugins[slot];
      const plugin = versions?.[versions.length - 1];
      if (plugin === undefined) {
        throw new RulePluginError(`未知规则槽: ${slot}`);
      }
      let parsed: unknown;
      try {
        parsed = plugin.paramSchema.parse(params);
      } catch (error) {
        throw new RulePluginError(
          `规则插件默认参数无效: ${plugin.key}@${plugin.version}: ${describeError(error)}`,
        );
      }
      return { plugin: plugin.key, version: plugin.version, params: parsed };
    },
  };
}

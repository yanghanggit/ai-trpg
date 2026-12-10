/**
 * 规则表或世界快照里对插件的引用；`params` 在进入注册表时校验。
 */
export type PluginRef = Readonly<{
  plugin: string;
  version: number;
  params: unknown;
}>;

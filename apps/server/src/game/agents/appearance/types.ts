import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import type { TraceContext } from "../../../var-files/trace";
import type {
  AppearanceVisibleState,
  AppearanceVisibleStatusEffect,
  AppearanceWornItem,
} from "../../kernel/item-kinds";

/** 锁定公式的输入：可序列化，渲染器只依赖它；`appearances.input` 是它的审计投影。 */
export type AppearanceRenderInput = {
  stylePack: string;
  /** 样式包的哈希；内容层一变，旧快照就不再是同一张。 */
  styleHash: string;
  form: string;
  worn: readonly AppearanceWornItem[];
  /** 参与外观的状态效果；已按 key 排序，空集合等于没有这一节。 */
  statusEffects: readonly AppearanceVisibleStatusEffect[];
  /** 动态那一格的来源；模板按它选合成效果还是用调用方给的那段。 */
  visibleState: AppearanceVisibleState;
  /** 按模板渲染出的任务文本；文本渲染器直接用它。 */
  task: string;
};

/** 渲染上下文：日志、轨迹与守卫；不进输入哈希。 */
export type AppearanceRenderContext = {
  /** 世界面守卫要拦截的角色名。 */
  forbiddenNames: readonly string[];
  /** 中文任务名，用于失败原因与轨迹。 */
  label: string;
  /** 只进日志与轨迹，不进提示词。 */
  actorName: string;
  maxIterations: number;
  logger?: Logger;
  trace?: TraceContext;
};

/** 渲染结果：文本，或没生成时的原因。 */
export type AppearanceRenderResult = {
  text: string | null;
  reason?: string;
};

/** 输入 → 文本。不写库、不广播、不读状态；缓存、落账与守卫归引擎。 */
export type AppearanceRenderer = {
  /** 实现指纹，进 key；实现或提示词一改，旧快照即失效。 */
  readonly id: string;
  render(
    input: AppearanceRenderInput,
    context: AppearanceRenderContext,
  ): Promise<AppearanceRenderResult>;
};

/** 渲染来源二选一：显式 `renderer`，或由 `service` 造默认 LLM 渲染器。 */
export type AppearanceParams = (
  | { renderer: AppearanceRenderer; service?: never }
  | { service: ChatCompletionService; renderer?: never }
) & {
  logger?: Logger;
  /** 所属回合的轨迹；有值则把这次推理并入该回合。 */
  trace?: TraceContext;
  maxIterations?: number;
};

/** 一次外观任务的输入：动态那一格的来源、广播策略与任务名。 */
export type AppearanceCall = {
  /** 动态那一格的来源：`statusEffects` 让外观自己合成，`given` 用调用方给的那段。 */
  visibleState: AppearanceVisibleState;
  /** 生成后是否把可见变化写成观察；广播策略归调用方。 */
  notify: boolean;
  /** 中文名，用于失败原因与轨迹。 */
  label: string;
};

/** 一次外观任务的成果：文本、是否复用旧快照，或没生成时的原因。 */
export type AppearanceOutcome = {
  ok: boolean;
  appearance: string | null;
  /** 输入命中已有快照，这次没有调用渲染器。 */
  reused: boolean;
  /** 这次落账是否通知到舞台（`notify` 且文本变化）。 */
  notified: boolean;
  /** 没生成时的原因：渲染失败，或渲染器没交出文本。 */
  reason?: string;
};

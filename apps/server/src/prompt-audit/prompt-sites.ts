/**
 * 提示词站点登记：哪些文本会进模型上下文。
 *
 * 单位是「一次请求从哪发起」，所以片段（`renderTask`、`renderHints`）不单独登记。
 * 层见 `docs/agents.md` 的「Prompt 分层」。`Record` 只保证这张表自己穷尽，
 * 与代码的双向包含由 `test/prompt-sites.test.ts` 守。
 *
 * 这张表也是 `audit:prompts` 的取文范围：只审会进模型上下文的文本。
 */

export const PROMPT_SITE_KEYS = [
  "actor-turn",
  "stage-turn",
  "world-turn",
  "death-plan",
  "recap",
  "affixes",
  "appearance",
  "status-effect-settlement",
  "bypass",
  "probe",
  "compact",
  "dialogue-audit",
  "prompt-audit",
] as const;

export type PromptSiteKey = (typeof PROMPT_SITE_KEYS)[number];

/** 注入文本进谁的上下文。 */
export type PromptTarget = "actor" | "stage" | "world" | "framework";

/** 通用回路的一种任务：任务文本由调用方给。 */
export type PromptTaskSource = {
  /** 任务提示词的构建符号。 */
  task: string;
  /** 任务文本装配的位置。 */
  builtAt: string;
  tools?: string;
};

export type PromptSite = {
  /** 任务提示词的构建符号；与 `tasks` 二选一。 */
  task?: string;
  /** 任务文本在 `messages` 里，`inputMessage` 只是标签。 */
  taskInMessages?: boolean;
  /** 宪法 / 风格包的构建符号。 */
  system?: string;
  /** 工具定义所在模块（装配层不算，核对时会验文件里确有定义）；逐 builder 的命名归 `test/tool-naming.test.ts`。 */
  tools?: string;
  /** 发起这次请求的位置。 */
  consumer: string;
  /** 通用回路的调用方；有它时 `consumer` 是回路本身。 */
  consumers?: readonly string[];
  /** 通用回路的任务来源；有它时 `task` 为空。 */
  tasks?: readonly PromptTaskSource[];
  /** 不需要自带 `task` / `system` 的原因。 */
  note?: string;
};

const AGENT = "src/game/agents";

export const PROMPT_SITES: Record<PromptSiteKey, PromptSite> = {
  "actor-turn": {
    task: `${AGENT}/actor-turn/prompt.ts:renderActorTurnInput`,
    system: "src/game/memory/prompts.ts:buildActorSystemPrompt",
    tools: `${AGENT}/actor-turn/tools.ts`,
    consumer: `${AGENT}/actor-turn/turn.ts:buildAgentActorPlan`,
  },
  "stage-turn": {
    task: `${AGENT}/stage-turn/prompt.ts:renderStageTurnInput`,
    system: "src/game/memory/prompts.ts:buildStageSystemPrompt",
    tools: `${AGENT}/stage-turn/tools.ts`,
    consumer: `${AGENT}/stage-turn/turn.ts:buildStageTurnPlan`,
  },
  "world-turn": {
    task: `${AGENT}/world-turn/prompt.ts:buildWorldTurnInput`,
    system: "src/game/memory/prompts.ts:buildWorldSystemPrompt",
    tools: `${AGENT}/world-turn/tools.ts`,
    consumer: `${AGENT}/world-turn/turn.ts:buildWorldTurnPlan`,
  },
  "death-plan": {
    task: `${AGENT}/death-plan/prompt.ts:buildDeathPlanInput`,
    tools: `${AGENT}/death-plan/tools.ts`,
    consumer: `${AGENT}/death-plan/turn.ts:runDeathPlan`,
    note: "死亡计划沿用死者 memory 里的 actor 宪法，不新建 system prompt",
  },
  recap: {
    task: `${AGENT}/recap/prompt.ts:buildRecapInput`,
    system: `${AGENT}/recap/prompt.ts:buildRecapSystemPrompt`,
    tools: `${AGENT}/recap/tools.ts`,
    consumer: `${AGENT}/recap/turn.ts:runRecap`,
  },
  affixes: {
    task: `${AGENT}/affixes/prompt.ts:buildAffixPrompt`,
    system: `${AGENT}/affixes/prompt.ts:buildAffixSystemPrompt`,
    tools: `${AGENT}/affixes/tools.ts`,
    consumer: `${AGENT}/affixes/run.ts:evaluateAffix`,
  },
  appearance: {
    tasks: [
      {
        task: `${AGENT}/appearance/prompt.ts:buildAppearanceFormula`,
        builtAt: `${AGENT}/appearance/subject.ts:loadAppearanceSubject`,
        tools: `${AGENT}/appearance/prompt.ts`,
      },
    ],
    system: `${AGENT}/appearance/style.ts:buildAppearanceStylePrompt`,
    consumer: `${AGENT}/appearance/render.ts:llmAppearanceRenderer`,
    note: "渲染器只收样式包与公式，输入由 subject 装配后传入",
  },
  "status-effect-settlement": {
    task: `${AGENT}/status-effect-settlement/prompt.ts:buildStatusEffectSettlementPrompt`,
    system: `${AGENT}/status-effect-settlement/prompt.ts:buildStatusEffectSettlementSystemPrompt`,
    tools: `${AGENT}/status-effect-settlement/tools.ts`,
    consumer: `${AGENT}/status-effect-settlement/run.ts:settleAgentStatusEffects`,
  },
  bypass: {
    consumers: [`${AGENT}/corpse/run.ts:inferCondition`],
    tasks: [
      {
        task: `${AGENT}/corpse/condition.ts:buildConditionInput`,
        builtAt: `${AGENT}/corpse/condition.ts:writeCondition`,
        tools: `${AGENT}/corpse/tool.ts`,
      },
    ],
    consumer: `${AGENT}/bypass/render.ts:renderWithMemory`,
    note: "旁路共用回路：任务文本由调用方给，system 沿用当事人记忆里的宪法",
  },
  probe: {
    task: `${AGENT}/probe/prompt.ts:buildProbeInput`,
    consumer: `${AGENT}/probe/turn.ts:runProbe`,
    note: "探针不新建宪法：system 沿用被问的那个实体的记忆",
  },
  compact: {
    task: `${AGENT}/compact/prompt.ts:buildCompactionInput`,
    system: `${AGENT}/compact/prompt.ts:buildCompactSystemPrompt`,
    consumer: `${AGENT}/compact/summarize.ts:summarizeMemory`,
  },
  "dialogue-audit": {
    task: `${AGENT}/dialogue-audit/prompt.ts:buildAuditMessage`,
    taskInMessages: true,
    system: `${AGENT}/dialogue-audit/prompt.ts:buildDialogueAuditSystemPrompt`,
    tools: `${AGENT}/dialogue-audit/prompt.ts`,
    consumer: `${AGENT}/dialogue-audit/judge.ts:createDeepSeekDialogueJudge`,
    note: "inputMessage 只是请求标签，待审台词在 human 消息里",
  },
  "prompt-audit": {
    task: "src/prompt-audit/audit.ts:renderAuditInput",
    system: "src/prompt-audit/audit.ts:AUDIT_SYSTEM_PROMPT",
    consumer: "src/prompt-audit/audit.ts:buildAuditRequest",
  },
};

export type PromptInjection = {
  /** `file:export`：注入文本的构建符号，或生成它的唯一通道。 */
  entry: string;
  targets: readonly PromptTarget[];
  note: string;
};

/**
 * 运行时注入的文本：写进记忆或拼在回合尾，不在某次请求的构造点上。
 * 它和 `task` / `system` 一样会进模型上下文，所以也要登记；差别只在时机。
 */
export const PROMPT_INJECTIONS: readonly PromptInjection[] = [
  {
    entry: "seeds/global-rules.ts:GLOBAL_RULES",
    targets: ["actor", "stage", "world", "framework"],
    note: "全局规则：所有世界共用的框架契约，建局时随世界快照进各实体宪法",
  },
  {
    entry: "seeds/world-function-prompts.ts:renderFunctionPrompt",
    targets: ["actor", "stage", "world", "framework"],
    note: "职能宪法的段落骨架与职责说明，与各职能口径同源渲染",
  },
  {
    entry: "seeds/world-functions/affixes.ts:AFFIXES_SPEC",
    targets: ["framework"],
    note: "词缀职能口径，建局时渲染进职能宪法",
  },
  {
    entry: "seeds/world-functions/recap.ts:RECAP_SPEC",
    targets: ["framework"],
    note: "回顾职能口径，建局时渲染进职能宪法",
  },
  {
    entry: "seeds/world-functions/dialogue-audit.ts:DIALOGUE_AUDIT_SPEC",
    targets: ["framework"],
    note: "台词审核职能口径，建局时渲染进职能宪法",
  },
  {
    entry: "seeds/world-functions/compact.ts:COMPACT_SPEC",
    targets: ["actor", "stage", "world"],
    note: "压缩职能口径，按记忆主体三类各渲染一份职能宪法",
  },
  {
    entry: "seeds/world-functions/status-effect-settlement.ts:STATUS_EFFECT_SETTLEMENT_SPEC",
    targets: ["framework"],
    note: "状态效果结算职能口径，建局时渲染进职能宪法",
  },
  {
    entry: "src/game/memory/knowledge-recall.ts:renderKnowledgeRecall",
    targets: ["actor"],
    note: "检索命中的世界记载/个人旧事，随回合写入 actor 检索记忆",
  },
  {
    entry: "src/game/memory/speech-examples.ts:renderSpeechExample",
    targets: ["actor"],
    note: "对话类动作落账后的语感参考，写进 actor 记忆",
  },
  {
    entry: "src/game/memory/prompts.ts:buildActorOpeningBriefing",
    targets: ["actor"],
    note: "开局简报，写进 actor memory 的第一条",
  },
  {
    entry: "src/game/memory/prompts.ts:buildActorOpeningObservation",
    targets: ["actor"],
    note: "开局处境快照，写进 actor memory 的第一条",
  },
  {
    entry: "src/game/memory/prompts.ts:buildStageOpeningBriefing",
    targets: ["stage"],
    note: "开场简报，写进 stage memory 的第一条",
  },
  {
    entry: "src/game/memory/prompts.ts:buildStageOpeningSnapshot",
    targets: ["stage"],
    note: "开局舞台基线，写进 stage memory 的第一条",
  },
  {
    entry: "src/game/memory/world-channel.ts:appendWorldNotification",
    targets: ["world"],
    note: "舞台上报，带「来自舞台的通知」标题写进 world memory",
  },
  {
    entry: "src/game/memory/world-channel.ts:appendStageDirective",
    targets: ["stage"],
    note: "世界裁决，带「世界裁决」标题写进 stage memory",
  },
  {
    entry: "src/game/agents/actor-turn/prompt-hints.ts:buildIterationHint",
    targets: ["actor"],
    note: "逐次迭代的临时提示（进度、暂存状态与终结规则），只拼在本次 inputMessage 上、不进历史与记忆",
  },
  {
    entry: "src/game/agents/turn-loop/turn.ts:buildTerminalNudge",
    targets: ["actor", "stage", "world", "framework"],
    note: "模型没调用终止工具时的纠偏，所有 agent loop 共用",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:renderEnvironmentChange",
    targets: ["actor"],
    note: "舞台环境变化的观察",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:renderAction",
    targets: ["actor"],
    note: "动作与其反馈的观察",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:statusEffectChangeText",
    targets: ["actor"],
    note: "状态效果挂上时的句子",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:statusEffectRemovalText",
    targets: ["actor"],
    note: "状态效果消失时的句子",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:appearanceChangeText",
    targets: ["actor"],
    note: "外观变化时的句子",
  },
  {
    entry: "src/game/kernel/observation-text/action.ts:renderAppearanceChange",
    targets: ["actor"],
    note: "外观变化的观察",
  },
  {
    entry: "src/game/kernel/observation-text/communication.ts:renderCall",
    targets: ["actor"],
    note: "传话的观察",
  },
  {
    entry: "src/game/kernel/observation-text/communication.ts:renderCommunication",
    targets: ["actor"],
    note: "对话与喊话的观察",
  },
  {
    entry: "src/game/kernel/observation-text/emanate.ts:renderEmanate",
    targets: ["actor"],
    note: "非语言公开表示的观察",
  },
  {
    entry: "src/game/kernel/observation-text/damage.ts:damageActionText",
    targets: ["actor"],
    note: "伤害动作的短语，由动作锁定",
  },
  {
    entry: "src/game/kernel/observation-text/damage.ts:renderDamage",
    targets: ["actor"],
    note: "受伤的观察，按观察者视角分流",
  },
  {
    entry: "src/game/kernel/observation-text/items.ts:renderExamine",
    targets: ["actor"],
    note: "查看的观察，目标与旁观者各一份",
  },
  {
    entry: "src/game/kernel/observation-text/items.ts:renderItemEvent",
    targets: ["actor"],
    note: "道具交接、使用与被窃取的观察",
  },
  {
    entry: "src/game/kernel/observation-text/wear.ts:wearPhrase",
    targets: ["actor"],
    note: "换装的匿名短语，按槽位选动词",
  },
  {
    entry: "src/game/kernel/observation-text/wear.ts:renderWear",
    targets: ["actor"],
    note: "换装的舞台观察，只写大类不写道具名",
  },
  {
    entry: "src/game/kernel/observation-text/templated.ts:renderTemplatedObservation",
    targets: ["actor"],
    note: "词缀观察模板的观察，引用段按收件人渲染",
  },
  {
    entry: "src/game/kernel/observation-text/text.ts:withAppearances",
    targets: ["actor"],
    note: "观察末尾另起一行的外观，认知隔离靠它",
  },
];

/**
 * 动作工具的说明与拒因：不在 `agents/<站点>/tools.ts` 里，按阶段归 `actions/{actor,stage,world}/*`
 * 的 `build*Tool`。按目录递归登记，新增动作不必回来改表。
 */
export const PROMPT_TOOL_MODULE_DIRS = ["src/game/actions/"] as const;

/**
 * 同一份状态的文本投影：既能拼进任务提示，也作为工具回执或观察回给模型。
 * 它没有自己的请求构造点，所以按文件登记；新增这类模块时同步加进来。
 */
export const PROMPT_PROJECTION_MODULES = [
  "src/game/item-state/describe.ts",
  "src/game/stage-state/zones.ts",
  "src/game/stage-state/gates.ts",
  "src/game/kernel/status-effects.ts",
  "src/game/route-recall/describe.ts",
  "src/game/agents/actor-turn/observed-stage.ts",
] as const;

/** 登记表一条路径的文件部分：`file:symbol` 取前者。 */
function fileOf(entry: string): string {
  const at = entry.indexOf(":");
  return at < 0 ? entry : entry.slice(0, at);
}

let cachedPromptTextFiles: ReadonlySet<string> | undefined;

/** 登记表里列出的全部文件，相对服务端根（`src/…` 或 `seeds/…`）。 */
export function promptTextFiles(): ReadonlySet<string> {
  if (cachedPromptTextFiles !== undefined) {
    return cachedPromptTextFiles;
  }
  const files = new Set<string>();
  const add = (entry: string | undefined): void => {
    if (entry !== undefined) {
      files.add(fileOf(entry));
    }
  };
  for (const site of Object.values(PROMPT_SITES)) {
    add(site.task);
    add(site.system);
    add(site.tools);
    add(site.consumer);
    for (const consumer of site.consumers ?? []) {
      add(consumer);
    }
    for (const task of site.tasks ?? []) {
      add(task.task);
      add(task.builtAt);
      add(task.tools);
    }
  }
  for (const injection of PROMPT_INJECTIONS) {
    add(injection.entry);
  }
  cachedPromptTextFiles = files;
  return files;
}

/** 这个文件里的字面文本会不会进模型上下文；路径相对服务端根（`src/…` 或 `seeds/…`）。 */
export function isRegisteredPromptFile(serverPath: string): boolean {
  return (
    PROMPT_TOOL_MODULE_DIRS.some((dir) => serverPath.startsWith(dir)) ||
    (PROMPT_PROJECTION_MODULES as readonly string[]).includes(serverPath) ||
    promptTextFiles().has(serverPath)
  );
}

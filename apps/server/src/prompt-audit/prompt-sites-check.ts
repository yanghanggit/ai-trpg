/**
 * 提示词站点登记的核对：只读源码，不 import 业务模块。
 *
 * 守卫测试与 `prompts:list --check` 共用这一份，不各写一遍。
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import {
  PROMPT_INJECTIONS,
  PROMPT_SITE_KEYS,
  PROMPT_SITES,
  type PromptInjection,
  type PromptSite,
} from "./prompt-sites";

/** 核对的对象：默认是真实登记表，测试可以换一份最小样本。 */
export type PromptSitesRegistry = {
  keys: readonly string[];
  sites: Readonly<Record<string, PromptSite>>;
  injections: readonly PromptInjection[];
};

export type PromptSitesCheck = {
  /** 空数组表示登记与代码一致。 */
  problems: string[];
  /** 扫到的请求构造点数，供调用方给下界。 */
  sites: number;
  /** 登记的注入文本条数。 */
  injections: number;
};

/** 一处模型请求的构造点。 */
type RequestSite = {
  /** `src/…:function` 或 `seeds/…:function`，与登记表的 `consumer` 同形。 */
  consumer: string;
  /** `inputMessage:` 的原文，用来核对它指向哪个构建符号。 */
  input: string;
  /** 整个参数对象的原文；任务文本写在 `messages` 里时要翻它。 */
  args: string;
  /** `site:` 的原文。 */
  site: string;
  line: number;
};

/** 返回类型里出现这些词，说明这个导出产出的是会进上下文的文本。 */
const TEXT_RETURN = /string|ObservationView/;

/** 推理循环自己构造请求，站点由调用方给；这里不当站点抓。 */
const LOOP_FILES = new Set(["src/llm/agent-loop.ts", "src/game/agents/turn-loop/turn.ts"]);
const LOOP_CALLS = new Set(["agentLoop", "runTurnLoop"]);

const TASK_FILE = /^src\/(game\/agents\/|prompt-audit\/audit\.ts)/;
const SYSTEM_FILE = /^src\/(game\/agents\/|game\/memory\/prompts\.ts|prompt-audit\/audit\.ts)/;
const INJECT_FILE =
  /^(src\/(game\/kernel\/observation-text\/|game\/memory\/|game\/agents\/actor-turn\/prompt-hints\.ts|game\/agents\/turn-loop\/turn\.ts)|seeds\/(global-rules\.ts|world-function-prompts\.ts|world-functions\/))/;
const TEXT_SCOPE = /^src\/(game\/memory\/prompts\.ts|game\/kernel\/observation-text\/)/;

/** 扫描根：登记表可指向 `src/` 与共享层 `seeds/`。 */
const SCAN_DIRS = ["src", "seeds"] as const;

/** `file:export` 拆成两半；只有 `file` 时视为模块。 */
function splitEntry(entry: string): { file: string; symbol?: string } {
  const index = entry.indexOf(":");
  return index < 0
    ? { file: entry }
    : { file: entry.slice(0, index), symbol: entry.slice(index + 1) };
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return tsFiles(path);
    }
    return entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")
      ? [path]
      : [];
  });
}

/** 最近的具名函数声明：对象方法、箭头函数都归到包住它的那个函数。 */
function enclosingFunction(node: ts.Node): string | undefined {
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) && current.name !== undefined) {
      return current.name.text;
    }
  }
  return undefined;
}

function propertyOf(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | undefined {
  return object.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name,
  );
}

const hasExport = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ??
    false);

/** 工具定义：`type: "function"` 且 `function.description` 写在同一处。 */
function isToolDefinition(node: ts.ObjectLiteralExpression): boolean {
  const type = propertyOf(node, "type")?.initializer;
  const fn = propertyOf(node, "function")?.initializer;
  return (
    type !== undefined &&
    ts.isStringLiteral(type) &&
    type.text === "function" &&
    fn !== undefined &&
    ts.isObjectLiteralExpression(fn) &&
    propertyOf(fn, "description") !== undefined
  );
}

function hasToolDefinition(source: ts.SourceFile): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }
    if (ts.isObjectLiteralExpression(node) && isToolDefinition(node)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** 核对登记表与源码是否一一对应；`root` 传服务端根目录（`apps/server`）。 */
export function checkPromptSites(
  root: string,
  registry: PromptSitesRegistry = {
    keys: PROMPT_SITE_KEYS,
    sites: PROMPT_SITES,
    injections: PROMPT_INJECTIONS,
  },
): PromptSitesCheck {
  const problems: string[] = [];
  const relative = (path: string): string => path.slice(root.length + 1);
  const sources = SCAN_DIRS.filter((dir) => existsSync(join(root, dir))).flatMap((dir) =>
    tsFiles(join(root, dir)).map((path) => ({
      path: relative(path),
      source: ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true),
    })),
  );
  // 工具定义在哪：装配模块只引类型，靠这条与契约模块分开。
  const toolFiles = new Set(
    sources.filter(({ source }) => hasToolDefinition(source)).map(({ path }) => path),
  );

  // 文件内 `const x = …` 的初值：`inputMessage: userContent` 要能追回 `renderAuditInput(…)`。
  const constants = new Map<string, string>();
  // `src/…:symbol` → 是否产出文本。
  const exported = new Map<string, { returnsText: boolean }>();
  const sites: RequestSite[] = [];
  const bypassConsumers: string[] = [];

  for (const { path, source } of sources) {
    const visit = (node: ts.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined
      ) {
        constants.set(`${path}:${node.name.text}`, node.initializer.getText(source));
      }
      if (ts.isFunctionDeclaration(node) && node.name !== undefined && hasExport(node)) {
        exported.set(`${path}:${node.name.text}`, {
          returnsText: node.type !== undefined && TEXT_RETURN.test(node.type.getText()),
        });
      }
      if (ts.isVariableStatement(node) && hasExport(node)) {
        for (const declaration of node.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) {
            exported.set(`${path}:${declaration.name.text}`, { returnsText: false });
          }
        }
      }

      const isLoop =
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        LOOP_CALLS.has(node.expression.text);
      const isRequest =
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "ChatCompletionRequest";
      if ((isLoop || isRequest) && !LOOP_FILES.has(path)) {
        const argument = node.arguments?.[0];
        if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
          problems.push(`${path}: 请求参数必须是对象字面量，否则登记表无法核对`);
        } else {
          const input = propertyOf(argument, "inputMessage");
          const copies = argument.properties.some(ts.isSpreadAssignment) && input === undefined;
          const owner = enclosingFunction(node);
          if (!copies) {
            if (owner === undefined) {
              problems.push(`${path}: 找不到请求所在的具名函数`);
            } else {
              sites.push({
                consumer: `${path}:${owner}`,
                input: input?.initializer.getText(source) ?? "",
                args: argument.getText(source),
                site: propertyOf(argument, "site")?.initializer.getText(source) ?? "",
                line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
              });
            }
          }
        }
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "renderWithMemory"
      ) {
        const owner = enclosingFunction(node);
        if (owner !== undefined) {
          bypassConsumers.push(`${path}:${owner}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  // 缺键由下面第 6 条报；这里给一个空站点，免得每条断言都要先判空。
  const EMPTY_SITE: PromptSite = { consumer: "" };
  const registered = registry.keys.map((key) => [key, registry.sites[key] ?? EMPTY_SITE] as const);
  const byConsumer = new Map(sites.map((site) => [site.consumer, site]));

  // 1. 构造点与登记表双向包含。
  if (byConsumer.size !== sites.length) {
    problems.push("同一个函数里构造了多次模型请求；站点与函数是一对一，请拆开后各自登记");
  }
  for (const site of sites) {
    if (!registered.some(([, entry]) => entry.consumer === site.consumer)) {
      problems.push(`未登记：${site.consumer}:${site.line} 构造了一次模型请求`);
    }
  }
  for (const [key, entry] of registered) {
    if (!byConsumer.has(entry.consumer)) {
      problems.push(`${key}: 登记了但找不到构造点（${entry.consumer}）`);
    }
  }

  // 2. 构造点的 site 与 inputMessage / 任务来源对得上。
  for (const [key, entry] of registered) {
    const found = byConsumer.get(entry.consumer);
    if (found === undefined) {
      continue;
    }
    if (found.site !== `"${key}"`) {
      problems.push(`${key}: 构造点写了 site: ${found.site || "（空）"}，与登记表不一致`);
    }
    if (entry.task !== undefined) {
      const symbol = splitEntry(entry.task).symbol;
      if (symbol === undefined) {
        problems.push(`${key}: task 必须写成 file:symbol`);
        continue;
      }
      // 任务文本走 human 消息时，inputMessage 只是请求标签。
      const haystack =
        entry.taskInMessages === true
          ? found.args
          : (constants.get(`${found.consumer.split(":")[0] ?? ""}:${found.input}`) ?? found.input);
      if (!haystack.includes(symbol)) {
        problems.push(`${key}: 请求里找不到登记的 ${symbol}`);
      }
      continue;
    }
    if (entry.tasks === undefined || entry.tasks.length === 0) {
      problems.push(`${key}: 既没有 task 也没有 tasks`);
      continue;
    }
    if (!/(?:input|task|call)\.(?:inputMessage|task)/.test(found.args)) {
      problems.push(`${key}: 任务由调用方给，任务文本应是参数（${found.input || "空"}）`);
    }
    if (entry.note === undefined) {
      problems.push(`${key}: 任务由调用方给，必须在 note 里说明为什么`);
    }
  }

  // 3. 旁路回路的调用方都登记了。
  const declared = registered.flatMap(([, entry]) => [...(entry.consumers ?? [])]);
  for (const consumer of bypassConsumers) {
    if (!declared.includes(consumer)) {
      problems.push(`未登记：${consumer} 通过旁路回路发起了一次推理`);
    }
  }
  for (const consumer of declared) {
    if (!bypassConsumers.includes(consumer)) {
      problems.push(`登记了但找不到旁路调用：${consumer}`);
    }
  }

  // 4. 登记的符号存在，且层与位置一致。
  const checkEntry = (key: string, entry: string, allowed: RegExp, layer: string): void => {
    const { file, symbol } = splitEntry(entry);
    if (!existsSync(join(root, file))) {
      problems.push(`${key}: ${layer} 指向的文件不存在（${file}）`);
      return;
    }
    if (symbol !== undefined && !exported.has(`${file}:${symbol}`)) {
      problems.push(`${key}: ${layer} 指向的符号没有导出（${entry}）`);
    }
    if (!allowed.test(file)) {
      problems.push(`${key}: ${layer} 不许放在 ${file}`);
    }
    if (layer.includes("tools") && !toolFiles.has(file)) {
      problems.push(`${key}: ${layer} 指向的文件里没有工具定义（${file}）`);
    }
  };
  for (const [key, entry] of registered) {
    checkSiteEntries(key, entry, checkEntry);
  }
  for (const injection of registry.injections) {
    checkEntry("inject", injection.entry, INJECT_FILE, "inject");
    if (injection.note.length === 0) {
      problems.push(`inject: ${injection.entry} 缺少 note`);
    }
  }

  // 5. 宪法与注入文本一个不漏。
  const known = new Set<string>([
    ...registered.flatMap(([, entry]) => (entry.system === undefined ? [] : [entry.system])),
    ...registry.injections.map((injection) => injection.entry),
  ]);
  for (const [entry, meta] of exported) {
    if (TEXT_SCOPE.test(splitEntry(entry).file) && meta.returnsText && !known.has(entry)) {
      problems.push(`未登记的提示词文本：${entry}`);
    }
  }

  // 6. 站点表的键与顺序一致（`Record` 只保证不缺，顺序另由这条守）。
  const keys = Object.keys(registry.sites);
  if (keys.length !== registry.keys.length || keys.some((key, i) => key !== registry.keys[i])) {
    problems.push("PROMPT_SITES 的键与 PROMPT_SITE_KEYS 不一致");
  }

  return { problems, sites: sites.length, injections: registry.injections.length };
}

type EntryCheck = (key: string, entry: string, allowed: RegExp, layer: string) => void;

function checkSiteEntries(key: string, site: PromptSite, check: EntryCheck): void {
  if (site.task !== undefined) {
    check(key, site.task, TASK_FILE, "task");
  }
  if (site.system !== undefined) {
    check(key, site.system, SYSTEM_FILE, "system");
  }
  if (site.tools !== undefined) {
    check(key, site.tools, /^src\//, "tools");
  }
  for (const task of site.tasks ?? []) {
    check(key, task.task, TASK_FILE, "tasks.task");
    check(key, task.builtAt, /^src\//, "tasks.builtAt");
    if (task.tools !== undefined) {
      check(key, task.tools, /^src\//, "tasks.tools");
    }
  }
}

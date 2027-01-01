/**
 * 提示词站点登记的守卫：判据在 `src/prompt-audit/prompt-sites-check.ts`，
 * 与 `prompts:list --check` 共用；这里守两件事——真实仓库干净，核对本身抓得住违规。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPromptSites, type PromptSitesRegistry } from "../src/prompt-audit/prompt-sites-check";

const real = checkPromptSites(join(import.meta.dirname, ".."));

describe("提示词站点登记", () => {
  it("构造点、任务来源与注入文本都与登记表一致", () => {
    expect(real.problems).toEqual([]);
  });

  it("扫到的构造点与登记的注入条数不为空", () => {
    // 解析失效时上面那条会「通过」，所以这里给下界。
    expect(real.sites).toBeGreaterThanOrEqual(12);
    expect(real.injections).toBeGreaterThanOrEqual(20);
  });
});

describe("核对自己抓得住违规", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const TASK = [
    "export function buildXInput(): string {",
    '  return "# 本回合任务\\n这一段是任务提示词，长度足够长。";',
    "}",
    "",
  ].join("\n");
  const TURN = [
    "export async function runX(): Promise<void> {",
    '  await runTurnLoop({ site: "x", name: "n", inputMessage: buildXInput(), messages: [], tools: [], handlers: {} }, []);',
    "}",
    "",
  ].join("\n");

  const TOOLS = [
    "export function buildXTool(): ToolDefinition {",
    "  return {",
    '    type: "function",',
    '    function: { name: "x", description: "做一件事。", parameters: { type: "object" } },',
    "  };",
    "}",
    "",
  ].join("\n");

  const REGISTRY: PromptSitesRegistry = {
    keys: ["x"],
    sites: {
      x: {
        task: "src/game/agents/x/prompt.ts:buildXInput",
        tools: "src/game/agents/x/tools.ts",
        consumer: "src/game/agents/x/turn.ts:runX",
      },
    },
    injections: [],
  };

  function fixture(overrides: Record<string, string> = {}): string {
    const files: Record<string, string> = {
      "src/game/agents/x/prompt.ts": TASK,
      "src/game/agents/x/tools.ts": TOOLS,
      "src/game/agents/x/turn.ts": TURN,
      ...overrides,
    };
    const root = mkdtempSync(join(tmpdir(), "prompt-sites-"));
    roots.push(root);
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), body, "utf8");
    }
    return root;
  }

  it("干净的最小样本没有问题", () => {
    expect(checkPromptSites(fixture(), REGISTRY).problems).toEqual([]);
  });

  it("构造点写的站点名与登记表不符", () => {
    const problems = checkPromptSites(
      fixture({ "src/game/agents/x/turn.ts": TURN.replace('site: "x"', 'site: "y"') }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("site:"));
  });

  it("新增构造点没登记", () => {
    const extra = [
      "export async function runY(): Promise<void> {",
      '  await runTurnLoop({ site: "x", name: "n", inputMessage: buildXInput(), messages: [], tools: [], handlers: {} }, []);',
      "}",
      "",
    ].join("\n");
    const problems = checkPromptSites(
      fixture({ "src/game/agents/x/extra.ts": extra }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("未登记"));
  });

  it("同一个函数里构造了两次", () => {
    const twice = [
      "export async function runX(): Promise<void> {",
      '  await runTurnLoop({ site: "x", name: "n", inputMessage: buildXInput(), messages: [], tools: [], handlers: {} }, []);',
      '  await runTurnLoop({ site: "x", name: "n", inputMessage: buildXInput(), messages: [], tools: [], handlers: {} }, []);',
      "}",
      "",
    ].join("\n");
    const problems = checkPromptSites(
      fixture({ "src/game/agents/x/turn.ts": twice }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("一对一"));
  });

  it("登记的符号没有导出", () => {
    const problems = checkPromptSites(
      fixture({
        "src/game/agents/x/prompt.ts":
          'export function buildOther(): string {\n  return "别的";\n}\n',
      }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("没有导出"));
  });

  it("tools 指向装配模块而不是定义", () => {
    const problems = checkPromptSites(
      fixture({
        "src/game/agents/x/tools.ts":
          'import type { ToolDefinition } from "../../../llm/types";\nexport type X = ToolDefinition;\n',
      }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("没有工具定义"));
  });

  it("新增注入文本没登记", () => {
    const problems = checkPromptSites(
      fixture({
        "src/game/kernel/observation-text/text.ts":
          'export function renderLeak(): string {\n  return "# 临时\\n未登记的一段观察文本。";\n}\n',
      }),
      REGISTRY,
    ).problems;
    expect(problems).toContainEqual(expect.stringContaining("未登记的提示词文本"));
  });
});

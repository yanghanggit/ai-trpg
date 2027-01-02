import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUDIT_SYSTEM_PROMPT,
  auditCacheKey,
  buildAuditRequest,
  collectPromptSnippets,
  extractPromptSnippets,
  parseAuditResponse,
} from "../src/prompt-audit/audit";
import {
  isRegisteredPromptFile,
  PROMPT_PROJECTION_MODULES,
  PROMPT_TOOL_MODULE_DIRS,
} from "../src/prompt-audit/prompt-sites";

const SLOT = "$" + "{name}";
const SOURCE = [
  'import { readFileSync } from "./a-very-long-module-specifier-name";',
  "",
  "function buildThing(name: string): string {",
  `  return \`默认效果已经结算，${SLOT} 只是运行时插值，这段文字应当被抽出并折叠成占位符。\`;`,
  "}",
  "",
  'const tool = { description: "这段工具描述也必须接受题材无关性审查，长度足够触发提取。" };',
].join("\n");

describe("prompt audit", () => {
  it("extracts literal prose and folds interpolations", () => {
    const snippets = extractPromptSnippets("demo.ts", SOURCE);

    expect(snippets).toHaveLength(2);
    expect(snippets[0]).toMatchObject({ file: "demo.ts", line: 4 });
    expect(snippets[0]?.text).toContain("⟨…⟩");
    expect(snippets[0]?.text).not.toContain("${");
    expect(snippets[1]).toMatchObject({ file: "demo.ts", line: 7 });
    expect(snippets.some((snippet) => snippet.text.includes("a-very-long"))).toBe(false);
  });

  it("groups findings by snippet id and tolerates missing fields", () => {
    const parsed = parseAuditResponse(`\`\`\`json
{"findings":[
  {"id":"s1","quote":"示例一","category":"setting-leak","severity":"high","reason":"r","suggestion":"s"},
  {"id":"s1","quote":"示例二","category":"mechanism-sample"},
  {"id":"s9","quote":"未知片段"}
]}
\`\`\``);

    expect(parsed.get("s1")).toHaveLength(2);
    expect(parsed.get("s1")?.[1]).toMatchObject({ severity: "high", reason: "" });
    expect(parsed.get("s9")).toHaveLength(1);
    expect(parsed.get("s2")).toBeUndefined();
  });

  it("rejects replies without a JSON object", () => {
    expect(() => parseAuditResponse("没有 JSON，只有一段说明")).toThrow();
  });

  it("judges content-instance dependence, not arbitrary genre fit", () => {
    // 判据换成「是否依赖内容包实例」之后，机制词汇表必须一起注入：
    // 否则审查器又会把 brawl / 窃取 / 敏捷 之类报成题材耦合。
    expect(AUDIT_SYSTEM_PROMPT).toContain("机制词汇一律不算泄漏");
    expect(AUDIT_SYSTEM_PROMPT).toContain("brawl");
    expect(AUDIT_SYSTEM_PROMPT).toContain("窃取");
    expect(AUDIT_SYSTEM_PROMPT).toContain("属性名：");
    expect(AUDIT_SYSTEM_PROMPT).not.toContain("换成完全不同的题材");
  });

  it("keys the cache by text, model and rubric version", () => {
    expect(auditCacheKey("同一段文本", "flash")).toBe(auditCacheKey("同一段文本", "flash"));
    expect(auditCacheKey("同一段文本", "flash")).not.toBe(auditCacheKey("同一段文本", "pro"));
    expect(auditCacheKey("同一段文本", "flash")).not.toBe(auditCacheKey("另一段文本", "flash"));
  });

  it("builds a deterministic review request", () => {
    const request = buildAuditRequest({
      items: [{ id: "s1", text: "需要审查的示例文本。" }],
      model: "flash",
    });

    expect(request.model).toBe("flash");
    expect(request.temperature).toBe(0);
    expect(request.messages[0]?.content).toContain("框架层文本审查器");
    expect(request.messages[1]?.content).toContain("需要审查的示例文本。");
  });
});

describe("审查取文范围", () => {
  /** 登记表用服务端相对路径（`src/…`），片段路径是仓库相对。 */
  const serverRoot = join(import.meta.dirname, "..");
  const repoRoot = join(serverRoot, "../..");
  const serverPathOf = (file: string): string =>
    relative(serverRoot, join(repoRoot, file)).split(sep).join("/");

  it("动作工具的说明与拒因、状态文本投影在范围内，引擎内部文案不在", () => {
    expect(isRegisteredPromptFile("src/game/actions/actor/say.ts")).toBe(true);
    expect(isRegisteredPromptFile("src/game/memory/prompts.ts")).toBe(true);
    expect(isRegisteredPromptFile("src/game/route-recall/describe.ts")).toBe(true);
    expect(isRegisteredPromptFile("src/game/persistence/appearances.ts")).toBe(false);
    expect(isRegisteredPromptFile("src/game/actor-plan/index.ts")).toBe(false);
  });

  it("共享层 seeds 的框架提示词在范围内，内容包数据不在", () => {
    expect(isRegisteredPromptFile("seeds/global-rules.ts")).toBe(true);
    expect(isRegisteredPromptFile("seeds/world-function-prompts.ts")).toBe(true);
    expect(isRegisteredPromptFile("seeds/world-functions/recap.ts")).toBe(true);
    expect(isRegisteredPromptFile("seeds/dark-fantasy/bell-monastery.ts")).toBe(false);

    const kept = collectPromptSnippets({ dir: join(serverRoot, "seeds"), repoRoot })
      .filter((snippet) => isRegisteredPromptFile(serverPathOf(snippet.file)))
      .map((snippet) => snippet.file);
    expect(kept).toContain("apps/server/seeds/global-rules.ts");
    expect(kept).toContain("apps/server/seeds/world-functions/compact.ts");
  });

  it("补登记的目录与文件都真实存在", () => {
    for (const path of [...PROMPT_TOOL_MODULE_DIRS, ...PROMPT_PROJECTION_MODULES]) {
      expect(existsSync(join(serverRoot, path)), path).toBe(true);
    }
  });

  it("真实源码里两类文件都被分开：工具描述进来、落账内部文案出去", () => {
    const kept = collectPromptSnippets({ dir: join(serverRoot, "src/game"), repoRoot })
      .filter((snippet) => isRegisteredPromptFile(serverPathOf(snippet.file)))
      .map((snippet) => snippet.file);

    expect(kept).toContain("apps/server/src/game/actions/actor/say.ts");
    expect(kept).toContain("apps/server/src/game/agents/actor-turn/tools.ts");
    expect(kept).not.toContain("apps/server/src/game/persistence/appearances.ts");
    expect(kept).not.toContain("apps/server/src/game/actor-plan/index.ts");
  });
});

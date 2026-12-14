/**
 * Options 写法守卫：`*Options` 只能装可选字段，`*Deps` 至少两个字段。
 *
 * 规则见 `docs/conventions.md`「参数与 Options」。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function listTsFiles(dir = ""): string[] {
  const base = dir === "" ? SRC : join(SRC, dir);
  return readdirSync(base, { withFileTypes: true }).flatMap((entry) => {
    const relative = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      return listTsFiles(relative);
    }
    return entry.isFile() && entry.name.endsWith(".ts") ? [relative] : [];
  });
}

/** 取 `type` 声明到顶层 `;` 的整段文本；`=>` 的 `>` 不配平尖括号。 */
function declarationText(source: string, start: number): string {
  const from = source.indexOf("=", start);
  let depth = 0;
  let quote: string | null = null;
  for (let i = from + 1; i < source.length; i += 1) {
    const char = source[i];
    if (quote !== null) {
      if (char === quote && source[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i === -1) {
        break;
      }
      continue;
    }
    if (char === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i) + 1;
      continue;
    }
    if (char === "{" || char === "(" || char === "[") {
      depth += 1;
    } else if (char === "}" || char === ")" || char === "]") {
      depth -= 1;
    } else if (char === ";" && depth === 0) {
      return source.slice(from + 1, i);
    }
  }
  return source.slice(from + 1);
}

/** 类型声明顶层对象字面量里的属性名，以及其中没有 `?` 的那些。 */
function propertiesOf(body: string): { all: string[]; required: string[] } {
  const all: string[] = [];
  const required: string[] = [];
  let depth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inBlockComment = false;
  for (const rawLine of body.split("\n")) {
    let line = rawLine;
    if (inBlockComment) {
      const end = line.indexOf("*/");
      if (end === -1) {
        continue;
      }
      line = line.slice(end + 2);
      inBlockComment = false;
    }
    const comment = line.indexOf("//");
    if (comment !== -1) {
      line = line.slice(0, comment);
    }
    const blockStart = line.indexOf("/*");
    if (blockStart !== -1) {
      const blockEnd = line.indexOf("*/", blockStart + 2);
      if (blockEnd === -1) {
        line = line.slice(0, blockStart);
        inBlockComment = true;
      } else {
        line = line.slice(0, blockStart) + line.slice(blockEnd + 2);
      }
    }
    if (depth === 1 && parenDepth === 0 && bracketDepth === 0) {
      const property = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:/.exec(line);
      if (property !== null) {
        all.push(property[1] ?? "");
        if (property[2] !== "?") {
          required.push(property[1] ?? "");
        }
      }
    }
    for (const char of line) {
      if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
      } else if (char === "(") {
        parenDepth += 1;
      } else if (char === ")") {
        parenDepth -= 1;
      } else if (char === "[") {
        bracketDepth += 1;
      } else if (char === "]") {
        bracketDepth -= 1;
      }
    }
  }
  return { all, required };
}

function declarationsOf(relative: string, suffix: string): { name: string; body: string }[] {
  const source = readFileSync(join(SRC, relative), "utf8");
  return [...source.matchAll(new RegExp(`^(?:export\\s+)?type\\s+(\\w+${suffix})\\b`, "gm"))].map(
    (match) => ({
      name: match[1] ?? "",
      body: declarationText(source, match.index),
    }),
  );
}

describe("Options 写法", () => {
  const files = listTsFiles();

  it("*Options 只含可选字段", () => {
    const violations: string[] = [];
    for (const relative of files) {
      for (const { name, body } of declarationsOf(relative, "Options")) {
        for (const property of propertiesOf(body).required) {
          violations.push(`${relative}: ${name}.${property} 必填`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("*Deps 至少打包两个字段", () => {
    const checked: string[] = [];
    const violations: string[] = [];
    for (const relative of files) {
      for (const { name, body } of declarationsOf(relative, "Deps")) {
        checked.push(name);
        const { all } = propertiesOf(body);
        if (all.length < 2) {
          violations.push(`${relative}: ${name} 只有 ${all.length} 个字段`);
        }
      }
    }
    expect(checked).toContain("GameJobDeps");
    expect(violations).toEqual([]);
  });
});

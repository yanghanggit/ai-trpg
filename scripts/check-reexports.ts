/** 二次导出守卫：禁止 `export ... from`、导出导入绑定与默认导出导入绑定（含类型）。 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
const roots = ["apps", "packages", "scripts"];
const ignoredDirs = new Set(["node_modules", "dist", "var", "coverage", ".git", ".vite"]);
const extensions = new Set([".ts", ".tsx"]);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const absolute = path.join(directory, name);
    if (statSync(absolute).isDirectory()) {
      return ignoredDirs.has(name) ? [] : listSourceFiles(absolute);
    }
    return extensions.has(path.extname(name)) && !name.endsWith(".d.ts") ? [absolute] : [];
  });
}

const violations: string[] = [];

for (const sourceRoot of roots) {
  for (const file of listSourceFiles(path.join(root, sourceRoot))) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    const source = readFileSync(file, "utf8");
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const importedNames = new Set<string>();
    for (const statement of sourceFile.statements) {
      if (ts.isImportDeclaration(statement) && statement.importClause) {
        const clause = statement.importClause;
        if (clause.name) importedNames.add(clause.name.text);
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const element of clause.namedBindings.elements) {
            importedNames.add(element.name.text);
          }
        }
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          importedNames.add(clause.namedBindings.name.text);
        }
      }
      if (ts.isImportEqualsDeclaration(statement)) {
        importedNames.add(statement.name.text);
      }
    }
    for (const statement of sourceFile.statements) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1;
      if (ts.isExportDeclaration(statement)) {
        if (statement.moduleSpecifier) {
          violations.push(`${relative}:${line}  export ... from`);
          continue;
        }
        if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          for (const element of statement.exportClause.elements) {
            const local = element.propertyName?.text ?? element.name.text;
            if (importedNames.has(local)) {
              violations.push(`${relative}:${line}  导出导入绑定 ${local}`);
            }
          }
        }
      }
      if (
        ts.isExportAssignment(statement) &&
        !statement.isExportEquals &&
        ts.isIdentifier(statement.expression) &&
        importedNames.has(statement.expression.text)
      ) {
        violations.push(`${relative}:${line}  默认导出导入绑定 ${statement.expression.text}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error("❌ 发现二次导出，请直接从定义模块 import：");
  for (const violation of violations) {
    console.error(`   ${violation}`);
  }
  process.exit(1);
}

console.log("✅ 二次导出检查通过");

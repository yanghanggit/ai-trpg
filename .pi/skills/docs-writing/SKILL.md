---
name: docs-writing
description: 编写或修改 docs/ 下的引擎文档时使用。规则所有者是 docs/README.md，本技能只补动手次序与 check-docs.mjs 的用法。
---

# 引擎文档写作

规则不在本技能里：`docs/README.md` 的「归属」「写作约束」「何时新建文档」是所有者，读原文。

## 开工前

先读那三节，再照同样次序动手：判归属层 → 找被取代的段落（默认删） → 决定并入还是新建。

## 收尾自检

`node .pi/skills/docs-writing/scripts/check-docs.mjs`，检查项见脚本头部注释；它判不了的留给「写作约束」。查不出的两条：

- 同篇内部指引写「见「某小节」」，不套 `→ 参见：[…](…)`——那是跨文档格式。
- 逐段过写作约束 2 与 4 的两问。

## 验证

`pnpm lint:md`，参数来自根 `package.json`。

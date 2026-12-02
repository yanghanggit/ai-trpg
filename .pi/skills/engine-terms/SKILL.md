---
name: engine-terms
description: 改动引擎概念的中文用词、提示词措辞或文档术语时使用。规则所有者是 docs/terminology.md，本技能只补动手次序与 check-terms.mjs 的用法。
---

# 引擎概念用词

规则不在本技能里：`docs/terminology.md` 的「四个实体」「机制词」「已废弃的说法」「新概念怎么定词」是所有者，读原文。

## 开工前

1. 先定概念再定词；概念含糊时不要顺手挑近义词。
2. 全仓搜同义词：代码注释、提示词、seed、测试断言一起搜，`git grep -n "场景"` 比通读快。
3. 同批改完：运行期文案、记忆与观察的标题、工具描述、断言、文档与索引。断言晚一批，测试必红。
4. 改完重灌：`pnpm db:reset --yes` 再 `pnpm db:seed`。

## 收尾自检

`node .pi/skills/engine-terms/scripts/check-terms.mjs`；扫描范围、`terms-allow` 与「只报告不阻断」的立场见脚本头部注释。发现即报告给用户，不自行扩大改动范围。

它查不出的两条：

- 内容层散文里的实体指代仍要正名：`场景` 只能用于叙事，不能指地点实体。
- 语义分层别按近义合并（`动作`/`行动`、`轮次`/`回合`），词表里各有定义。

## 验证

提示词或内容有改动时另跑 `pnpm lint` 与 `pnpm -C apps/server test:run`。

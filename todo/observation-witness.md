# 观察与见证收尾

- 受众类型定型：现在是 `MessageAudience`（公共事件受众与 metadata 类型）加 `ObservationAudience`（观察收件范围，`private` 带 `actorId`），待确认保留两个还是合成一个。
- `ObservationMetadata` 里的词缀字段 `witness?` / `affixName?`（`StageEventMetadata` 继承）未收，待确认收进专有字段还是保留。
- 见证 `visibility: "target"` 且目标是锚点时：公共事件被关，观察却回退成舞台广播；语义靠 `settlement/witness.ts` 的分支隐性决定，待确认是否收紧成内容校验。
- 方案 B（把见证并进 observation 词族、改 op 与工具名）未做，留待与[词缀与触发命名](affix-naming.md)一起定。

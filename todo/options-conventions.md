# 游戏 Options 写法

- `EnqueueJobOptions` / `JobListFilter` 的 `gameId`、`serializationKey`（`jobs/types.ts`）。
- `RagSearchOptions.access`（`rag/types.ts`，信息披露门槛）。
- `TraceGcOptions.gameSlug`、`GameSnapshotOptions`、`MemoryDumpOptions`、`ListSnapshotsOptions`（`debug/`）。
- `AgentLoopOptions` 的回合语义字段（`finalRoundHint`、`terminalTools`、`maxTerminalNudges`、`errorRetries`）。

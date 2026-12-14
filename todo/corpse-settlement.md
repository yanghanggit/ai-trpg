# 尸体收尾

## 缺陷

- 收尾没有认领：`POST /turns/deaths` 与 `turn.death` 作业能同时收同一具尸体（`settleCorpseTask` 不复查 `status`，`markCorpseTaskFinished` 无条件写，掉落会写两份）。先定「谁认领」：加认领列/租约，还是让同步端点只入队。

## 语义待定

- `settleDeaths` 只回报本次宣布的；第二步扫出的「已宣布未收尾」补跑完不进报告、不打日志。没给 `service` 时那圈循环也是空转。
- inline 但没 `inferenceService`：只宣布、不入队，任务留在 `pending` 没人推。
- `failed` 是终态且作业 `maxAttempts: 1`：一次模型抖动就永久失败，没有重跑入口。
- `listCorpseTasks` 默认 `limit: 100`：补跑扫全剧时超过 100 具会静默漏。

## 命名尾巴

- 作业身份仍是 `turn.death` / `deaths` / `DEATH_QUEUE` / `DEATH_JOB` / 串行键 `death:<game>:<actor>`。
- `graph.deaths` 与 admin 里 41 处 `deaths` 装的都是 `CorpseTaskState`。
- 三个同名 `deaths`：`game/deaths`（宣布）、`game/persistence/deaths.ts`（读写）、`game-ops/deaths`（编排）。

## 契约与测试

- 响应 schema 与类型的漂移只有 `DeathReport` 有往返测试（`test/death-report.test.ts`）；`CorpseTaskState`、列表包装、graph 投影同样能静默丢字段。
- `ActorTurnOutput.corpseTasks` 只有测试读，HTTP 不暴露，CLI 靠打印整个对象顺带输出。
- `GET /games/:game/deaths` 只有一条路由测试，没有客户端（admin 读的是 graph）。
- `listCorpseTasksOp` 用 `getGameStateSlice` 只为取 `game.id`，`getGameMeta` 就够。

## 验证欠账

- 没跑真实模型 e2e：inline 当场收尾、无服务留待收尾、补跑扫「已宣布未收尾」。

## 作业体系与用词

- 术语表没有 `work`：`DeathWork` / `runCorpseWork` 指「一次收尾的产物」，与 `job` 同形不同物，要么登记，要么改成一个不与 job 混淆的名字。
- 术语表写「`task` 只指 `corpse_tasks`」，但 `dev/prompt-sites.ts` 的 `task` 字段指 prompt 的任务段：改成限定说法，两边各自说清。
- `src/jobs/types.ts` 开头解释旧系统 `task` 的那段，容易被读成现行概念：注明只是历史原因，或压掉。
- 驱动面只写在文档里，代码不拦：定要不要检测「同一局同时被直驱与请求面推进」。

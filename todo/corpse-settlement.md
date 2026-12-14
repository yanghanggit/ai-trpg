# 尸体收尾

## 语义待定

- `settleDeaths` 只回报本次宣布的；第二步扫出的「已宣布未收尾」补跑完不进报告、不打日志。没给 `service` 时那圈循环也是空转。
- inline 但没 `inferenceService`：只宣布、不入队，任务留在 `pending` 没人推。
- `failed` 是终态且作业 `maxAttempts: 1`：一次模型抖动就永久失败，没有重跑入口。

## 契约与测试

- `ActorTurnOutput.corpseTasks` 只有测试读，HTTP 不暴露，CLI 靠打印整个对象顺带输出。

## 验证欠账

- 没跑真实模型 e2e：inline 当场收尾、无服务留待收尾、补跑扫「已宣布未收尾」。

## 作业体系与用词

- 术语表没有 `work`：`DeathWork` / `runCorpseWork` 指「一次收尾的产物」，与 `job` 同形不同物，要么登记，要么改成一个不与 job 混淆的名字。
- 术语表写「`task` 只指 `corpse_tasks`」，但 `dev/prompt-sites.ts` 的 `task` 字段指 prompt 的任务段：改成限定说法，两边各自说清。
- `src/jobs/types.ts` 开头解释旧系统 `task` 的那段，容易被读成现行概念：注明只是历史原因，或压掉。

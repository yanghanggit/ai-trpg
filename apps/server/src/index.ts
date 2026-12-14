import { config as loadEnvFile } from "dotenv";
import { buildApp } from "./app";
import { openDatabase } from "./db/connect";
import { DEEPSEEK_SERVICE } from "./deepseek";
import { loadEnv, ROOT_ENV_FILE } from "./env";
import {
  APPEARANCE_QUEUE,
  CORPSE_QUEUE,
  createTurnJobRegistry,
  STORY_QUEUE,
  TURN_QUEUE,
} from "./game-ops";
import { JobChangeBroker, JobStore, JobWorker } from "./jobs";
import type { Logger } from "./logging";

loadEnvFile({ path: ROOT_ENV_FILE, quiet: true });

const env = loadEnv();
// 连接池跟着进程走：路由只拿访问器，测试与 OpenAPI 导出不必建连接。
const { db, pool, databaseUrl } = openDatabase();

/**
 * 作业状态推送的订阅源：一条常驻 `LISTEN` 连接。
 *
 * 它只服务 SSE，不参与任何业务判断——推送丢了，客户端按游标重查就能补回来。
 * 在监听端口之前启动，客户端一连上来就能收到后续变更。
 */
const broker = new JobChangeBroker({ databaseUrl, logger: jobLogger() });
broker.start();

const app = await buildApp({ env, db: () => db, broker });

/**
 * 回合作业在本进程里跑：入队与执行同一个部署单元，`dev` 一条命令就能推进回合。
 *
 * 拆到独立进程（`pnpm job:worker`）是扩容选项，不是当前形态；无论哪种，串行键都在库里，
 * 同一局的回合不会并发。
 */
const worker = new JobWorker({
  store: new JobStore(db),
  registry: createTurnJobRegistry({
    db: () => db,
    services: () => ({ service: DEEPSEEK_SERVICE, inferenceService: DEEPSEEK_SERVICE }),
  }),
  queues: [TURN_QUEUE, CORPSE_QUEUE, APPEARANCE_QUEUE, STORY_QUEUE],
  logger: jobLogger(),
});

void worker.start().catch((error: unknown) => {
  app.log.error(error, "回合作业 worker 退出");
});

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

/**
 * 进程心跳：只证明事件循环还活着、这行日志还能按时打出来。
 *
 * 占位用途——`unref` 让它不拖住退出。以后要接活体探针或指标，从这一处往外长。
 */
const HEARTBEAT_INTERVAL_MS = 60_000;
const heartbeat = setInterval(() => {
  const memory = process.memoryUsage();
  app.log.info(
    {
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    },
    "进程心跳",
  );
}, HEARTBEAT_INTERVAL_MS);
heartbeat.unref();

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "收到退出信号，正在关闭服务");
  clearInterval(heartbeat);
  // 先停领取与订阅，再关连接池：正在跑的回合要能把自己的心跳与结果写完。
  await worker.stop();
  await broker.stop();
  await app.close();
  await pool.end();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

/** 作业层只传「一句文本 + 可选错误」，pino 那边则是结构化对象在前。 */
function jobLogger(): Logger {
  const log = (level: "debug" | "info" | "warn" | "error", message: string, args: unknown[]) => {
    app.log[level](detailOf(args), message);
  };
  return {
    debug: (message, ...args) => log("debug", message, args),
    info: (message, ...args) => log("info", message, args),
    warn: (message, ...args) => log("warn", message, args),
    error: (message, ...args) => log("error", message, args),
  };
}

function detailOf(args: readonly unknown[]): Record<string, unknown> {
  const [first] = args;
  if (first === undefined) {
    return {};
  }
  return first instanceof Error ? { err: first } : { detail: first };
}

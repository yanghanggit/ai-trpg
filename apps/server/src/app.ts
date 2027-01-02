import type { EmbeddingProvider } from "@ai-trpg/embedding/types";
import { API_VERSION, APP_VERSION } from "@ai-trpg/shared";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { Database } from "./db/pool";
import type { Env } from "./env";
import { parseCorsOrigins } from "./env";
import { isAdmin } from "./identity";
import type { JobChangeBroker } from "./jobs/broker";
import type { ChatCompletionService } from "./llm/protocol";
import { createRoutes } from "./routes";
import { registerErrorHandler } from "./routes/error-handler";
import { assertAdminToken, claimedToken, resolveSessionUser } from "./routes/session";
import type { StreamLimits } from "./routes/stream-limits";

export type BuildAppOptions = {
  /** 测试与 OpenAPI 生成时关闭日志，避免污染输出。 */
  logger?: boolean;
  /** 作业状态推送的订阅源；由进程入口持有并启动，测试可以不传。 */
  broker?: JobChangeBroker;
  /** SSE 的三条上限（每身份并发数 / 单流寿命 / 积压字节）；用例把它调小。 */
  streamLimits?: StreamLimits;
  /** 建局知识库同步 provider；缺省用共享 HTTP provider，用例注入确定性实现。 */
  knowledgeProvider?: EmbeddingProvider;
  /** 同步重算外观用的推理服务（开发期 `status-effect-add`）；缺省跳过外观重算。 */
  inferenceService?: ChatCompletionService;
};

/**
 * 组装一个可注入、可测试的 Fastify 实例；监听端口由调用方负责。
 *
 * `db` 只在处理请求时取用，装配阶段不建连接。
 */
export async function buildApp(
  env: Env,
  db: () => Database,
  {
    logger = true,
    broker,
    streamLimits,
    knowledgeProvider,
    inferenceService,
  }: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const loggerConfig: FastifyServerOptions["logger"] = logger
    ? {
        level: env.LOG_LEVEL,
        transport:
          env.NODE_ENV === "development"
            ? {
                target: "pino-pretty",
                options: { translateTime: "SYS:standard", ignore: "pid,hostname" },
              }
            : undefined,
      }
    : false;

  const app = Fastify({ logger: loggerConfig }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // 方法要显式列全：@fastify/cors 缺省只放 GET/HEAD/POST，而删局是 DELETE——
  // 浏览器会先在预检里被拒，报出来的却是「连不上服务端」，极难查。
  await app.register(cors, {
    origin: parseCorsOrigins(env.CORS_ORIGINS),
    methods: ["GET", "HEAD", "POST", "DELETE"],
  });

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "AI TRPG API",
        description: "AI 跑团服务端的 HTTP 契约；客户端类型由它生成。",
        version: APP_VERSION,
      },
      tags: [
        { name: "system", description: "服务状态与元信息" },
        { name: "account", description: "开发期身份" },
        { name: "games", description: "建局、状态与事件流" },
        { name: "actions", description: "玩家动作与调试接管" },
        { name: "plans", description: "待执行回合计划：建 / 读 / 执行 / 放弃" },
        { name: "turns", description: "显式推进会话的一层" },
        { name: "inspect", description: "探针、记忆与名字审计" },
        { name: "traces", description: "过程轨迹（只读）" },
      ],
    },
    transform: jsonSchemaTransform,
    // 带 `id` 的 schema（`.meta({ id })`）进 `components.schemas`：客户端因此拿到具名类型。
    transformObject: jsonSchemaTransformObject,
  });

  registerErrorHandler(app);

  // 后台口令守卫：解析会话后，是运维的请求先过这道闸。
  app.addHook("onRequest", async (request) => {
    if (claimedToken(request, { allowQueryToken: true }).length === 0) {
      return;
    }
    const user = await resolveSessionUser(db(), request, { allowQueryToken: true });
    if (user !== null && isAdmin(user.username)) {
      assertAdminToken(request, env.ADMIN_TOKEN);
    }
  });

  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  await app.register(
    createRoutes(db, {
      ...(broker === undefined ? {} : { broker }),
      ...(streamLimits === undefined ? {} : { streamLimits }),
      ...(knowledgeProvider === undefined ? {} : { knowledgeProvider }),
      ...(inferenceService === undefined ? {} : { inferenceService }),
      listen: { host: env.HOST, port: env.PORT },
    }),
  );

  if (env.NODE_ENV === "production" && env.CORS_ORIGINS.trim() === "*") {
    app.log.warn("CORS_ORIGINS=* 仅建议用于开发环境，生产环境请配置具体来源");
  }

  app.log.debug({ apiVersion: API_VERSION }, "路由已注册");

  return app;
}

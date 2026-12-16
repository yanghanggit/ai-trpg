/**
 * 开发期账号：登录、登出与当前身份。
 *
 * 登录只接受三个种子用户，共用开发期口令；会话令牌存临时 KV，登出即撤销。
 */

import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Database } from "../db/pool";
import { users } from "../db/schema";
import { HttpError } from "../http-error";
import { DEV_PASSWORD, isAdmin, SEED_USERS } from "../identity";
import {
  claimedToken,
  createSession,
  deleteSession,
  isDevPassword,
  requireUser,
} from "../plugins/auth";

const accountUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  isAdmin: z.boolean(),
});

const loginBody = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const loginResponseSchema = z.object({
  token: z.string(),
  user: accountUserSchema,
});

export function createAuthRoutes(db: () => Database): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      "/auth/login",
      {
        schema: {
          tags: ["account"],
          summary: "开发期登录",
          description: "三个种子用户共用开发期口令；成功返回会话令牌与当前身份。",
          body: loginBody,
          response: { 200: loginResponseSchema },
        },
      },
      async (request) => {
        const { username, password } = request.body;
        const registered = SEED_USERS.find((user) => user.username === username);
        if (registered === undefined || !isDevPassword(password, DEV_PASSWORD)) {
          throw new HttpError(401, "unauthorized", "用户名或密码不正确");
        }
        const [row] = await db()
          .select({ id: users.id, username: users.username, displayName: users.displayName })
          .from(users)
          .where(eq(users.username, username))
          .limit(1);
        if (!row) {
          throw new HttpError(401, "unauthorized", "用户名或密码不正确");
        }
        const token = await createSession(db(), row.id);
        return {
          token,
          user: { ...row, isAdmin: isAdmin(row.username) },
        };
      },
    );

    app.post(
      "/auth/logout",
      {
        schema: {
          tags: ["account"],
          summary: "退出当前会话",
          description: "删除当前会话令牌；令牌已失效时同样返回成功。",
          response: { 200: z.object({ ok: z.literal(true) }) },
        },
      },
      async (request) => {
        const token = claimedToken(request);
        if (token.length === 0) {
          throw new HttpError(401, "unauthorized", "缺少 Authorization: Bearer <token>");
        }
        await deleteSession(db(), token);
        return { ok: true as const };
      },
    );

    app.get(
      "/me",
      {
        schema: {
          tags: ["account"],
          summary: "当前身份",
          description: "返回当前会话对应的身份与是否运维。",
          response: { 200: z.object({ user: accountUserSchema }) },
        },
      },
      async (request) => {
        const user = await requireUser(db(), request);
        return { user: { ...user, isAdmin: isAdmin(user.username) } };
      },
    );
  };
}

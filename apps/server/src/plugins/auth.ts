/**
 * 开发期身份：登录签发会话令牌，请求用 `Authorization: Bearer <token>` 或 SSE 的 `?token=`。
 *
 * 会话存在 UNLOGGED 临时 KV（`session:<token>`），带 TTL；登录、登出与鉴权都在这里。
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Database } from "../db/pool";
import { users } from "../db/schema";
import { deleteEphemeral, readEphemeral, writeEphemeral } from "../ephemeral/store";
import { HttpError } from "../http-error";
import { isAdmin } from "../identity";

export type AuthUser = {
  id: string;
  username: string;
  displayName: string;
};

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_KEY_PREFIX = "session:";

type SessionValue = { userId: string };
type SessionCacheEntry = { token: string; user: AuthUser | null };

const sessionCache = new WeakMap<FastifyRequest, SessionCacheEntry>();

function sessionKey(token: string): string {
  return `${SESSION_KEY_PREFIX}${token}`;
}

/** 从请求里取令牌：`Authorization: Bearer <token>`，SSE 还接受 `?token=<token>`。 */
export function claimedToken(
  request: FastifyRequest,
  options: { allowQueryToken?: boolean } = {},
): string {
  const header = request.headers.authorization;
  const match = header === undefined ? null : /^Bearer\s+(.+)$/i.exec(header.trim());
  const fromHeader = match?.[1]?.trim() ?? "";
  const fromQuery =
    options.allowQueryToken === true && typeof request.query === "object" && request.query !== null
      ? String((request.query as { token?: unknown }).token ?? "").trim()
      : "";
  return fromHeader.length > 0 ? fromHeader : fromQuery;
}

function sameSecret(given: string, expected: string): boolean {
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 供登录路由校验开发期口令。 */
export function isDevPassword(password: string, expected: string): boolean {
  return sameSecret(password, expected);
}

export async function createSession(
  db: Database,
  userId: string,
  options: { now?: Date } = {},
): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await writeEphemeral(
    db,
    sessionKey(token),
    { userId } satisfies SessionValue,
    SESSION_TTL_MS,
    options,
  );
  return token;
}

export async function deleteSession(db: Database, token: string): Promise<boolean> {
  return deleteEphemeral(db, sessionKey(token));
}

function parseSession(value: unknown): SessionValue | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "userId" in value &&
    typeof (value as { userId?: unknown }).userId === "string"
  ) {
    return { userId: (value as { userId: string }).userId };
  }
  return null;
}

async function findSessionUser(db: Database, token: string): Promise<AuthUser | null> {
  const entry = await readEphemeral<SessionValue>(db, sessionKey(token));
  if (entry === null) {
    return null;
  }
  const session = parseSession(entry.value);
  if (session === null) {
    await deleteSession(db, token);
    return null;
  }
  const [row] = await db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);
  if (!row) {
    await deleteSession(db, token);
    return null;
  }
  return row;
}

/** 解析当前请求的会话用户；每个请求只查一次库。 */
export async function resolveSessionUser(
  db: Database,
  request: FastifyRequest,
  options: { allowQueryToken?: boolean } = {},
): Promise<AuthUser | null> {
  const token = claimedToken(request, options);
  if (token.length === 0) {
    return null;
  }
  const cached = sessionCache.get(request);
  if (cached !== undefined && cached.token === token) {
    return cached.user;
  }
  const user = await findSessionUser(db, token);
  sessionCache.set(request, { token, user });
  return user;
}

export async function requireUser(
  db: Database,
  request: FastifyRequest,
  options: { allowQueryToken?: boolean } = {},
): Promise<AuthUser> {
  const token = claimedToken(request, options);
  if (token.length === 0) {
    throw new HttpError(
      401,
      "unauthorized",
      options.allowQueryToken === true
        ? "缺少 Authorization: Bearer <token>（或 ?token=<token>）"
        : "缺少 Authorization: Bearer <token>",
    );
  }
  const user = await resolveSessionUser(db, request, options);
  if (user === null) {
    throw new HttpError(401, "unauthorized", "会话无效或已过期，请重新登录");
  }
  return user;
}

/**
 * 后台口令：配了 `ADMIN_TOKEN` 之后，运维身份的请求还要多带一个 `x-admin-token`。
 *
 * 这是运维入口的共享口令，不是登录；只约束运维身份，玩家端只带会话令牌。
 */
export function assertAdminToken(request: FastifyRequest, expected: string | undefined): void {
  if (expected === undefined || expected.length === 0) {
    return;
  }
  const header = request.headers["x-admin-token"];
  const given = (Array.isArray(header) ? header[0] : header)?.trim() ?? "";
  if (given.length === 0) {
    throw new HttpError(
      401,
      "unauthorized",
      "缺少 x-admin-token：服务端配了 ADMIN_TOKEN，客户端要在 VITE_ADMIN_TOKEN 里给同一个值",
    );
  }
  if (!sameSecret(given, expected)) {
    throw new HttpError(401, "unauthorized", "x-admin-token 与服务端 ADMIN_TOKEN 不一致");
  }
}

export async function requireAdmin(db: Database, request: FastifyRequest): Promise<AuthUser> {
  const user = await requireUser(db, request);
  if (!isAdmin(user.username)) {
    throw new HttpError(403, "forbidden", "该入口只对运维身份开放");
  }
  return user;
}

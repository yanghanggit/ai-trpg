/** 测试用登录 helper：走真实 `/auth/login` 拿会话令牌。 */

import { DEFAULT_DEV_PASSWORD, DEFAULT_DEVELOPER_USERNAME } from "@ai-trpg/shared";
import type { FastifyInstance } from "fastify";

export type TestSession = {
  token: string;
  authorization: string;
};

function sessionFrom(token: string): TestSession {
  return { token, authorization: `Bearer ${token}` };
}

export async function loginAs(
  app: FastifyInstance,
  username: string = DEFAULT_DEVELOPER_USERNAME,
): Promise<TestSession> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: DEFAULT_DEV_PASSWORD },
  });
  if (response.statusCode !== 200) {
    throw new Error(`登录失败：${username} → ${response.statusCode} ${response.body}`);
  }
  return sessionFrom((response.json() as { token: string }).token);
}

export async function loginViaHttp(
  baseUrl: string,
  username: string = DEFAULT_DEVELOPER_USERNAME,
): Promise<TestSession> {
  const response = await fetch(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: DEFAULT_DEV_PASSWORD }),
  });
  if (!response.ok) {
    throw new Error(`登录失败：${username} → ${response.status} ${await response.text()}`);
  }
  return sessionFrom(((await response.json()) as { token: string }).token);
}

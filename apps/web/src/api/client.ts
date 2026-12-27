import { createApiClient } from "@ai-trpg/api-client/client";
import { unwrap } from "@ai-trpg/api-client/errors";
import { DEFAULT_SERVER_PORT, serverBaseUrl } from "@ai-trpg/shared";

/**
 * 服务端地址：优先用 `.env` 的 VITE_API_BASE_URL；未配置时跟随页面主机名，
 * 这样用局域网 IP 打开页面就会请求同一台机器的服务端。
 */
function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) {
    return configured;
  }
  return serverBaseUrl(DEFAULT_SERVER_PORT, window.location.hostname);
}

export const apiBaseUrl = resolveApiBaseUrl();

const SESSION_TOKEN_KEY = "ai-trpg.session-token";

function currentSessionToken(): string | null {
  const token = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  return token === null || token.length === 0 ? null : token;
}

export function hasSessionToken(): boolean {
  return currentSessionToken() !== null;
}

export function clearSessionToken(): void {
  window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
}

/** 开发期登录：用账号口令换会话令牌，令牌只存在当前标签页。 */
export async function login(input: {
  username: string;
  password: string;
}): Promise<{ username: string; displayName: string }> {
  const payload = unwrap(await api.POST("/api/v1/auth/login", { body: input }));
  window.sessionStorage.setItem(SESSION_TOKEN_KEY, payload.token);
  return { username: payload.user.username, displayName: payload.user.displayName };
}

/** 退出登录：撤销服务端会话并清掉本地令牌。 */
export async function logout(): Promise<void> {
  if (currentSessionToken() === null) {
    return;
  }
  try {
    await api.POST("/api/v1/auth/logout");
  } catch {
    // 网络失败也结束本地会话。
  } finally {
    clearSessionToken();
  }
}

/** 订阅作业流时取会话令牌；没有登录直接拒绝。 */
export async function getSessionToken(): Promise<string> {
  const token = currentSessionToken();
  if (token === null) {
    throw new Error("尚未登录");
  }
  return token;
}

export const api = createApiClient(apiBaseUrl);

api.use({
  async onRequest({ request }) {
    const token = currentSessionToken();
    if (token !== null) {
      request.headers.set("Authorization", `Bearer ${token}`);
    }
    return request;
  },
});

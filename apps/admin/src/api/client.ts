import { createApiClient } from "@ai-trpg/api-client/client";
import { createSessionAuth } from "@ai-trpg/api-client/session";
import {
  DEFAULT_ADMIN_USERNAME,
  DEFAULT_DEV_PASSWORD,
  DEFAULT_SERVER_PORT,
  serverBaseUrl,
} from "@ai-trpg/shared";

/**
 * 服务端地址：优先用 `.env` 的 VITE_API_BASE_URL；未配置时跟随页面主机名。
 *
 * 跟随主机名是后台能走局域网的关键：用局域网 IP 打开页面时，请求就去同一台机器的
 * 服务端端口，而不是访问者自己的本机回环地址。
 */
function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configured) {
    return configured;
  }
  return serverBaseUrl(DEFAULT_SERVER_PORT, window.location.hostname);
}

export const apiBaseUrl = resolveApiBaseUrl();

/** 后台固定用运维身份 `admin` 自动登录。 */
export const adminUsername = import.meta.env.VITE_ADMIN_USERNAME?.trim() || DEFAULT_ADMIN_USERNAME;

/**
 * 后台口令：与服务端 `ADMIN_TOKEN` 是同一个值，走 `x-admin-token` 头。
 *
 * 配了 `ADMIN_TOKEN` 却不填这里时，每条请求都会 401 并说明原因。
 */
const adminToken = import.meta.env.VITE_ADMIN_TOKEN?.trim() ?? "";

const session = createSessionAuth({
  baseUrl: apiBaseUrl,
  username: adminUsername,
  password: import.meta.env.VITE_ADMIN_PASSWORD?.trim() || DEFAULT_DEV_PASSWORD,
});

export const api = createApiClient(apiBaseUrl);

api.use({
  async onRequest({ request }) {
    request.headers.set("Authorization", `Bearer ${await session.ensureToken()}`);
    if (adminToken.length > 0) {
      request.headers.set("x-admin-token", adminToken);
    }
    return request;
  },
});

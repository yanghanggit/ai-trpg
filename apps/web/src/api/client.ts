import { createApiClient, createSessionAuth } from "@ai-trpg/api-client";
import {
  DEFAULT_DEV_PASSWORD,
  DEFAULT_DEVELOPER_USERNAME,
  DEFAULT_SERVER_PORT,
  serverBaseUrl,
} from "@ai-trpg/shared";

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

/** Web 默认开发身份；`player` 可在 `.env` 里显式指定。 */
export const playerUsername =
  import.meta.env.VITE_PLAYER_USERNAME?.trim() || DEFAULT_DEVELOPER_USERNAME;

const session = createSessionAuth({
  baseUrl: apiBaseUrl,
  username: playerUsername,
  password: import.meta.env.VITE_PLAYER_PASSWORD?.trim() || DEFAULT_DEV_PASSWORD,
});

export const getSessionToken = () => session.ensureToken();

export const api = createApiClient(apiBaseUrl);

api.use({
  async onRequest({ request }) {
    request.headers.set("Authorization", `Bearer ${await session.ensureToken()}`);
    return request;
  },
});

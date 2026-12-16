/**
 * HTTP 客户端：一次性进程，一次请求，不缓存世界状态。
 *
 * 默认用开发期身份与口令自动登录；显式给 `--token` / `AGENT_API_TOKEN` 时直接使用该会话令牌。
 */

import {
  API_VERSION,
  DEFAULT_DEV_PASSWORD,
  DEFAULT_DEVELOPER_USERNAME,
  DEFAULT_SERVER_PORT,
} from "@ai-trpg/shared";

export type ApiClient = {
  base: string;
  call: (request: ApiRequest) => Promise<unknown>;
  /** SSE 等绕过 `call()` 的入口也用它取当前会话令牌。 */
  getToken: () => Promise<string>;
  /** 自动登录的临时会话在命令结束时登出；显式令牌不动。 */
  dispose: () => Promise<void>;
};

export type ApiRequest = {
  method: "GET" | "POST" | "DELETE";
  /** 以 `/` 开头的 API 路径，例如 `/games/crow-run-1`。 */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
};

export type GlobalFlags = {
  base?: string;
  token?: string;
  username?: string;
  password?: string;
  adminToken?: string;
  timeout?: string;
};

/** 服务端返回的结构化错误。 */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiFailure";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function baseUrl(flag: string | undefined): string {
  const raw = flag ?? process.env.AGENT_API_BASE_URL ?? `http://127.0.0.1:${DEFAULT_SERVER_PORT}`;
  return new URL(raw).toString().replace(/\/+$/, "");
}

function usernameOf(flag: string | undefined): string {
  const raw = (flag ?? process.env.AGENT_API_USERNAME ?? DEFAULT_DEVELOPER_USERNAME).trim();
  return raw.length === 0 ? DEFAULT_DEVELOPER_USERNAME : raw;
}

function passwordOf(flag: string | undefined): string {
  const raw = flag ?? process.env.AGENT_API_PASSWORD ?? "";
  return raw.length === 0 ? DEFAULT_DEV_PASSWORD : raw;
}

/**
 * 后台口令：`--admin-token` → `ADMIN_TOKEN`。运维身份的每个请求都要带。
 */
function adminToken(flag: string | undefined): string | undefined {
  const raw = (flag ?? process.env.ADMIN_TOKEN ?? "").trim();
  return raw.length === 0 ? undefined : raw;
}

function timeoutMs(flag: string | undefined): number {
  const value = Number(flag ?? process.env.AGENT_API_TIMEOUT ?? 120_000);
  if (!Number.isFinite(value) || value <= 0) {
    throw new ApiFailure(0, "invalid_timeout", "--timeout 必须为正数（毫秒）");
  }
  return value;
}

type JsonResponse = {
  ok: boolean;
  status: number;
  payload: unknown;
  text: string;
};

async function fetchJson(url: URL, init: RequestInit, timeout: number): Promise<JsonResponse> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  const text = await response.text();
  let payload: unknown = text;
  try {
    payload = JSON.parse(text);
  } catch {
    // 非 JSON 响应原样保留，便于排查代理 / 网关错误。
  }
  return { ok: response.ok, status: response.status, payload, text };
}

function failureOf(response: JsonResponse): ApiFailure {
  const record =
    typeof response.payload === "object" && response.payload !== null
      ? (response.payload as Record<string, unknown>)
      : {};
  return new ApiFailure(
    response.status,
    typeof record.error === "string" ? record.error : "request_failed",
    typeof record.message === "string" ? record.message : response.text,
    record.details,
  );
}

/** 不依赖已有会话的登录请求；`login` 命令与自动登录共用。 */
export async function loginSession(flags: GlobalFlags): Promise<Record<string, unknown>> {
  const base = baseUrl(flags.base);
  const username = usernameOf(flags.username);
  const password = passwordOf(flags.password);
  const timeout = timeoutMs(flags.timeout);
  const response = await fetchJson(
    new URL(`${base}/api/${API_VERSION}/auth/login`),
    {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    },
    timeout,
  );
  if (!response.ok) {
    throw failureOf(response);
  }
  return response.payload as Record<string, unknown>;
}

export function createApiClient(flags: GlobalFlags): ApiClient {
  const base = baseUrl(flags.base);
  const explicitToken = (flags.token ?? process.env.AGENT_API_TOKEN ?? "").trim();
  if (flags.token !== undefined && explicitToken.length === 0) {
    throw new ApiFailure(0, "missing_token", "--token 不能为空");
  }
  const username = usernameOf(flags.username);
  const password = passwordOf(flags.password);
  const admin = adminToken(flags.adminToken);
  const timeout = timeoutMs(flags.timeout);

  let token: string | null = explicitToken.length > 0 ? explicitToken : null;
  let autoLoggedIn = false;
  let pendingLogin: Promise<string> | null = null;

  async function ensureToken(): Promise<string> {
    if (token !== null) {
      return token;
    }
    pendingLogin ??= (async () => {
      const result = await loginSession({
        base,
        username,
        password,
        ...(flags.timeout === undefined ? {} : { timeout: flags.timeout }),
      });
      const issued = result.token;
      if (typeof issued !== "string" || issued.length === 0) {
        throw new ApiFailure(0, "login_failed", "登录响应缺少 token");
      }
      token = issued;
      autoLoggedIn = true;
      return issued;
    })();
    try {
      return await pendingLogin;
    } finally {
      pendingLogin = null;
    }
  }

  return {
    base,
    async call(request) {
      const auth = await ensureToken();
      const url = new URL(`${base}/api/${API_VERSION}${request.path}`);
      for (const [key, value] of Object.entries(request.query ?? {})) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
      const response = await fetchJson(
        url,
        {
          method: request.method,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${auth}`,
            ...(admin === undefined ? {} : { "x-admin-token": admin }),
            ...(request.body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        },
        timeout,
      );
      if (!response.ok) {
        throw failureOf(response);
      }
      return response.payload;
    },
    async getToken() {
      return ensureToken();
    },
    async dispose() {
      if (!autoLoggedIn || token === null) {
        return;
      }
      const current = token;
      token = null;
      autoLoggedIn = false;
      try {
        await fetchJson(
          new URL(`${base}/api/${API_VERSION}/auth/logout`),
          {
            method: "POST",
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${current}`,
              ...(admin === undefined ? {} : { "x-admin-token": admin }),
            },
          },
          timeout,
        );
      } catch {
        // 退出失败不覆盖命令结果；会话会按 TTL 过期。
      }
    },
  };
}

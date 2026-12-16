/** 开发期客户端会话：需要时用固定账号登录，拿到会话令牌后复用。 */

export type SessionAuthOptions = {
  baseUrl: string;
  username: string;
  password: string;
};

export type SessionAuth = {
  ensureToken: () => Promise<string>;
};

type LoginResponse = {
  token?: unknown;
  message?: unknown;
};

export function createSessionAuth(options: SessionAuthOptions): SessionAuth {
  const { baseUrl, username, password } = options;
  let token: string | null = null;
  let pending: Promise<string> | null = null;

  async function login(): Promise<string> {
    const response = await globalThis.fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const payload = (await response.json().catch(() => null)) as LoginResponse | null;
    if (!response.ok) {
      const message =
        payload !== null && typeof payload.message === "string"
          ? payload.message
          : `登录失败（HTTP ${response.status}）`;
      throw new Error(message);
    }
    if (payload === null || typeof payload.token !== "string" || payload.token.length === 0) {
      throw new Error("登录响应缺少 token");
    }
    token = payload.token;
    return payload.token;
  }

  return {
    async ensureToken() {
      if (token !== null) {
        return token;
      }
      pending ??= login().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}

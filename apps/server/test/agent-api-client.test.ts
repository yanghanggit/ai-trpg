/** `agent-api` 客户端的请求头与开发期自动登录。 */

import { DEFAULT_DEV_PASSWORD, DEFAULT_DEVELOPER_USERNAME } from "@ai-trpg/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "../src/cli/agent-api/client";

const originalFetch = globalThis.fetch;

type Sent = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
};

function stubFetch(): Sent[] {
  const calls: Sent[] = [];
  globalThis.fetch = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    });
    const payload = url.endsWith("/auth/login")
      ? {
          token: "session-auto",
          user: { id: "u1", username: DEFAULT_DEVELOPER_USERNAME, displayName: "开发者" },
        }
      : { ok: true };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

describe("agent-api 请求头", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it("给了会话令牌与 --admin-token 就带 x-admin-token", async () => {
    const calls = stubFetch();
    const client = createApiClient({ token: "session-admin", adminToken: "s3cret" });
    await client.call({ method: "GET", path: "/me" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers["x-admin-token"]).toBe("s3cret");
    expect(calls[0]?.headers.Authorization).toBe("Bearer session-admin");
  });

  it("省略时读 ADMIN_TOKEN", async () => {
    vi.stubEnv("ADMIN_TOKEN", "from-env");
    const calls = stubFetch();
    const client = createApiClient({ token: "session-admin" });
    await client.call({ method: "GET", path: "/me" });
    expect(calls[0]?.headers["x-admin-token"]).toBe("from-env");
  });

  it("普通会话什么都不带：没配口令就不发 x-admin-token", async () => {
    const calls = stubFetch();
    const client = createApiClient({ token: "session-player" });
    await client.call({ method: "GET", path: "/me" });
    expect(calls[0]?.headers["x-admin-token"]).toBeUndefined();
    expect(calls[0]?.headers.Authorization).toBe("Bearer session-player");
  });

  it("没给令牌就按默认开发身份登录，并用登录令牌请求；dispose 登出", async () => {
    const calls = stubFetch();
    const client = createApiClient({});
    await client.call({ method: "GET", path: "/me" });

    expect(calls[0]?.url).toContain("/api/v1/auth/login");
    expect(calls[0]?.method).toBe("POST");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      username: DEFAULT_DEVELOPER_USERNAME,
      password: DEFAULT_DEV_PASSWORD,
    });
    expect(calls[1]?.headers.Authorization).toBe("Bearer session-auto");
    expect(calls[1]?.headers["x-admin-token"]).toBeUndefined();

    await client.dispose();
    expect(calls[2]?.url).toContain("/api/v1/auth/logout");
    expect(calls[2]?.headers.Authorization).toBe("Bearer session-auto");
  });

  it("自动登录的运维 dispose 登出也带 x-admin-token", async () => {
    const calls = stubFetch();
    const client = createApiClient({ username: "admin", adminToken: "s3cret" });
    await client.call({ method: "GET", path: "/me" });
    await client.dispose();

    expect(calls[2]?.url).toContain("/api/v1/auth/logout");
    expect(calls[2]?.headers["x-admin-token"]).toBe("s3cret");
  });
});

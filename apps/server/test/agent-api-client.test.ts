/**
 * `agent-api` 的请求头：运维身份要带 `x-admin-token`，玩家身份不需要。
 *
 * 服务端在 `ADMIN_TOKEN` 配了之后，运维的每个请求都要证明知道口令；这条把它接进 CLI，
 * 省掉「用 curl 才能验运维侧」的绕路。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient, type GlobalFlags } from "../src/cli/agent-api/client";

const originalFetch = globalThis.fetch;

function sentHeaders(flags: GlobalFlags): Record<string, string> {
  const calls: RequestInit[] = [];
  globalThis.fetch = vi.fn(async (_url: URL | string, init?: RequestInit) => {
    calls.push(init ?? {});
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  void createApiClient(flags).call({ method: "GET", path: "/me" });
  return (calls[0]?.headers ?? {}) as Record<string, string>;
}

describe("agent-api 请求头", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it("给了 --admin-token 就带 x-admin-token", async () => {
    const headers = sentHeaders({ token: "admin", adminToken: "s3cret" });
    expect(headers["x-admin-token"]).toBe("s3cret");
    expect(headers.Authorization).toBe("Bearer admin");
  });

  it("省略时读 ADMIN_TOKEN", async () => {
    vi.stubEnv("ADMIN_TOKEN", "from-env");
    expect(sentHeaders({ token: "admin" })["x-admin-token"]).toBe("from-env");
  });

  it("玩家身份什么都不带：没配口令就不发这个头", async () => {
    const headers = sentHeaders({ token: "demo" });
    expect(headers["x-admin-token"]).toBeUndefined();
    expect(headers.Authorization).toBe("Bearer demo");
  });
});

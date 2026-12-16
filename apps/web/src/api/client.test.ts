import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, hasSessionToken, login, logout } from "./client";

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("api client", () => {
  it("登录后带令牌请求，退出时撤销并清掉本地令牌", async () => {
    const requests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      requests.push(request);
      if (request.url.endsWith("/auth/login")) {
        return new Response(
          JSON.stringify({
            token: "session-token",
            user: { id: "u1", username: "player", displayName: "玩家" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (request.url.endsWith("/auth/logout")) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ user: { id: "u1", username: "player", displayName: "玩家" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(login({ username: "player", password: "123" })).resolves.toEqual({
      username: "player",
      displayName: "玩家",
    });
    expect(hasSessionToken()).toBe(true);

    await api.GET("/api/v1/me");
    const me = requests.find((request) => request.url.endsWith("/api/v1/me"));
    expect(me?.headers.get("Authorization")).toBe("Bearer session-token");

    await logout();
    const out = requests.find((request) => request.url.endsWith("/auth/logout"));
    expect(out?.method).toBe("POST");
    expect(out?.headers.get("Authorization")).toBe("Bearer session-token");
    expect(hasSessionToken()).toBe(false);
  });

  it("未登录时请求不带 Authorization", async () => {
    const requests: Request[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        requests.push(request);
        return new Response(
          JSON.stringify({
            status: "ok",
            service: "ai-trpg-server",
            version: "0.1.0",
            apiVersion: "v1",
            uptimeSeconds: 1,
            serverTime: new Date().toISOString(),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    await api.GET("/api/v1/health");
    expect(requests[0]?.headers.get("Authorization")).toBeNull();
  });
});

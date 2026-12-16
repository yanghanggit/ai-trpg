import { afterEach, describe, expect, it, vi } from "vitest";
import { api, playerUsername } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("先用配置账号登录，再用会话令牌请求接口", async () => {
    const requests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      requests.push(request);
      const payload = request.url.endsWith("/auth/login")
        ? {
            token: "session-token",
            user: { id: "u1", username: "developer", displayName: "开发者" },
          }
        : { user: { id: "u1", username: "developer", displayName: "开发者" } };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await api.GET("/api/v1/me");

    const login = requests.find((request) => request.url.endsWith("/auth/login"));
    expect(login?.method).toBe("POST");
    expect(await login?.json()).toEqual({
      username: playerUsername,
      password: "123",
    });
    const me = requests.find((request) => request.url.endsWith("/api/v1/me"));
    expect(me?.headers.get("Authorization")).toBe("Bearer session-token");
  });
});

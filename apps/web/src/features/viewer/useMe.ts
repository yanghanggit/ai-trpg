import { unwrap } from "@ai-trpg/api-client/errors";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 当前身份：`GET /me` 顺便验证会话令牌是否生效。 */
export function useMe(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => unwrap(await api.GET("/api/v1/me")).user,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    enabled: options.enabled ?? true,
  });
}

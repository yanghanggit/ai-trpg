import { ApiError } from "@ai-trpg/api-client/errors";
import { JobFailure, jobFailureNotice } from "@ai-trpg/api-client/job";

/** 一次请求 / 回合失败：玩家能读的一句话，加上它属于哪一类。 */
export type ApiFailure = {
  message: string;
  /** `rejected` = 这一步不合规（含内容审核拒绝）；`unavailable` = 设施故障 / 暂时性失败 / 超时。 */
  kind: "rejected" | "unavailable";
};

/** 只有 4xx 是「这一步不合规」，其余都算设施问题。 */
function kindOfStatus(status: number): ApiFailure["kind"] {
  return status >= 400 && status < 500 ? "rejected" : "unavailable";
}

/** 把传输错误 / 服务端结构化错误统一成「一句话 + 它属于哪一类」。 */
export function describeApiFailure(error: unknown): ApiFailure {
  if (error instanceof ApiError) {
    const body = error.body;
    const message =
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string"
        ? body.message
        : `请求失败（HTTP ${error.status}）`;
    return { message, kind: kindOfStatus(error.status) };
  }

  if (error instanceof JobFailure) {
    const notice = jobFailureNotice(error.code, error.message);
    return {
      message: notice.message,
      kind: notice.tone === "rejected" ? "rejected" : "unavailable",
    };
  }

  if (error instanceof TypeError) {
    return { message: "无法连接服务端，请确认服务已启动且地址正确", kind: "unavailable" };
  }

  if (error instanceof Error) {
    return { message: error.message, kind: "unavailable" };
  }

  return { message: "未知错误", kind: "unavailable" };
}

/** 只要一句话的地方（记录、连接卡片、入口页）：分类在这里没有用处。 */
export function describeApiError(error: unknown): string {
  return describeApiFailure(error).message;
}

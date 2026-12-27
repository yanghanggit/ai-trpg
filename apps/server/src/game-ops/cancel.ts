/**
 * 取消窗口：`close()` 之后不再中断模型调用。
 *
 * `wrap` 在每次调用前查信号，调用本身也带着信号，所以在等的那一发会被掐断；
 * 关窗前用 `recheck` 问一次库，免得轮询间隔吞掉刚点下的取消。
 */

import { JobCanceledError } from "../jobs/errors";
import type { JobContext } from "../jobs/types";
import type { ChatCompletionService } from "../llm/protocol";
import { ChatCompletionRequest } from "../llm/types";

export type CancelWindow = {
  /** 窗口内被撤了就抛；关窗后什么都不做。 */
  throwIfCanceled: () => void;
  /** 窗口内的模型调用带取消信号；中止错误统一成取消。 */
  wrap: (service: ChatCompletionService) => ChatCompletionService;
  /** 问一次库里的取消请求，让信号跟上。 */
  recheck: () => Promise<void>;
  /** 关窗：之后到达的取消不再生效。 */
  close: () => void;
};

export function cancelWindow(context: JobContext): CancelWindow {
  let open = true;

  const reasonOf = (): Error =>
    context.signal.reason instanceof Error ? context.signal.reason : new JobCanceledError();

  const throwIfCanceled = (): void => {
    if (!open || !context.signal.aborted) {
      return;
    }
    throw reasonOf();
  };

  return {
    throwIfCanceled,
    recheck: async () => {
      if (open) {
        await context.checkCancel();
      }
    },
    close: () => {
      open = false;
    },
    wrap: (service) => ({
      async complete(request) {
        throwIfCanceled();
        try {
          return await service.complete(
            new ChatCompletionRequest({ ...request, signal: context.signal }),
          );
        } catch (error) {
          // 被撤时底层抛的是传输错误：统一成取消，别让作业看起来像失败。
          if (context.signal.aborted) {
            throw reasonOf();
          }
          throw error;
        }
      },
    }),
  };
}

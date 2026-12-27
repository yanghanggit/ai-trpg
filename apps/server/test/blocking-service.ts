import type { ChatCompletionService } from "../src/llm/protocol";

/** 一直阻塞到取消的假服务：取消信号一到就按 `signal.reason` 拒绝。 */
export class BlockingService implements ChatCompletionService {
  private notifyStarted: (() => void) | undefined;
  readonly isStarted = new Promise<void>((resolve) => {
    this.notifyStarted = resolve;
  });

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]): Promise<never> {
    this.notifyStarted?.();
    const signal = request.signal;
    if (signal === undefined) {
      throw new Error("阻塞服务需要取消信号");
    }
    return await new Promise<never>((_, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }
}

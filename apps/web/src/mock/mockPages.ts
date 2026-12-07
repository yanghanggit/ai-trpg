import { entryMock } from "./pages/entry";
import { innMock } from "./pages/game";
import type { MockPage } from "./types";

/**
 * mock 目录：一屏只演一件事，按「正式端的一页 × 一种数据来源」登记。
 *
 * 局内页按剧本各成一页——断桥客栈先立起来，另外两个剧本（枯钟修道院、鸦葬岗）
 * 照同一个形状补在后面，不必动目录的读法。
 */
export const mockPages: MockPage[] = [entryMock, innMock];

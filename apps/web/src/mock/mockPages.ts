import { entryMock } from "./pages/entry";
import { bellMock, crowMock, innMock } from "./pages/game";
import type { MockPage } from "./types";

/** mock 目录：一屏只演一件事，入口一屏，局内按剧本各一屏。 */
export const mockPages: MockPage[] = [entryMock, innMock, bellMock, crowMock];

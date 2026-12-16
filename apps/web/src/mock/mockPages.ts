import {
  entryContinueMock,
  entryLoadMock,
  entryLobbyMock,
  entryLoginMock,
  entryNewMock,
} from "./pages/entry";
import { bellMock, crowMock, innMock } from "./pages/game";
import type { MockPage } from "./types";

/** mock 目录：入口按层拆屏，局内按剧本各一屏。 */
export const mockPages: MockPage[] = [
  entryLoginMock,
  entryLobbyMock,
  entryNewMock,
  entryContinueMock,
  entryLoadMock,
  innMock,
  bellMock,
  crowMock,
];

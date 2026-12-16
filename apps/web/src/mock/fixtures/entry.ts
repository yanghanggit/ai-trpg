import type {
  ContinuePageData,
  EntryGameSummary,
  EntrySnapshot,
  LoadPageData,
  LobbyPageData,
  LoginPageData,
  NewGamePageData,
} from "../../pages/entry/types";

const identity = { username: "developer", displayName: "开发者" };

const packs = [
  "dark-fantasy:broken-bridge-inn",
  "dark-fantasy:bell-monastery",
  "dark-fantasy:crow-grave",
];

const innGame: EntryGameSummary = {
  slug: "broken-bridge-inn",
  name: "断桥客栈",
  contentVersion: "dark-fantasy",
  status: "active",
  clock: 12,
  updatedAt: "2026-04-12T09:30:00.000Z",
};

const monasteryGame: EntryGameSummary = {
  slug: "bell-monastery",
  name: "钟楼修道院",
  contentVersion: "dark-fantasy",
  status: "closed",
  clock: 4,
  updatedAt: "2026-04-11T16:20:00.000Z",
};

const games: EntryGameSummary[] = [innGame, monasteryGame];
const activeGames: EntryGameSummary[] = [innGame];

const snapshots: EntrySnapshot[] = [
  {
    snapshotId: "20260412T093000Z",
    createdAt: "2026-04-12T09:30:00.000Z",
    action: "到达客栈",
    dbVersion: 12,
    contentVersion: "dark-fantasy",
    parts: 5,
  },
  {
    snapshotId: "20260412T081500Z",
    createdAt: "2026-04-12T08:15:00.000Z",
    action: null,
    dbVersion: 8,
    contentVersion: "dark-fantasy",
    parts: 5,
  },
];

export const loginFixtures = {
  ready: { hint: "开发期账号：developer / admin / player，口令 123" },
  loginError: { hint: "开发期账号：developer / admin / player，口令 123" },
  loginPending: { hint: "开发期账号：developer / admin / player，口令 123" },
} satisfies Record<string, LoginPageData>;

export const lobbyFixtures = {
  ready: { identity },
  exitError: { identity },
} satisfies Record<string, LobbyPageData>;

export const newGameFixtures = {
  ready: { packs },
  noPacks: { packs: [] },
  packsError: { packsError: "无法连接服务端，请确认服务已启动且地址正确" },
  createError: { packs },
  createPending: { packs },
} satisfies Record<string, NewGamePageData>;

export const continueFixtures = {
  loading: {},
  ready: { games: activeGames },
  empty: { games: [] },
  loadError: { gamesError: "无法读取我的局，请稍后重试" },
} satisfies Record<string, ContinuePageData>;

export const loadFixtures = {
  pickGame: { step: "pick-game", games },
  noGames: { step: "pick-game", games: [] },
  gamesError: { step: "pick-game", gamesError: "无法读取我的局，请稍后重试" },
  loadingSnapshots: { step: "pick-snapshot", game: innGame },
  pickSnapshot: { step: "pick-snapshot", game: innGame, snapshots },
  noSnapshots: { step: "pick-snapshot", game: innGame, snapshots: [] },
  snapshotsError: {
    step: "pick-snapshot",
    game: innGame,
    snapshotsError: "读取快照失败，请稍后重试",
  },
  restoreError: { step: "pick-snapshot", game: innGame, snapshots },
  restorePending: { step: "pick-snapshot", game: innGame, snapshots },
} satisfies Record<string, LoadPageData>;

export type LoginMockState = keyof typeof loginFixtures;
export type LobbyMockState = keyof typeof lobbyFixtures;
export type NewGameMockState = keyof typeof newGameFixtures;
export type ContinueMockState = keyof typeof continueFixtures;
export type LoadMockState = keyof typeof loadFixtures;

/** 入口流程的数据与回调类型；页面只吃 props。 */

export type EntryIdentity = {
  username: string;
  displayName: string;
};

export type LoginPageData = {
  /** 账号提示。 */
  hint?: string;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type LoginHandler = (input: LoginRequest) => Promise<void>;

export type LobbyPageData = {
  identity: EntryIdentity;
};

export type LobbyHandlers = {
  onNewGame: () => void;
  onContinue: () => void;
  onLoad: () => void;
  onExit: () => Promise<void>;
};

export type EntryGameSummary = {
  slug: string;
  name: string;
  contentVersion: string;
  status: "active" | "closed";
  turnClock: number;
  roundClock: number;
  updatedAt: string;
};

export type NewGamePageData = {
  /** 可选内容包；`undefined` 表示还没读到。 */
  packs?: string[];
  /** 内容包读取失败。 */
  packsError?: string;
};

export type CreateGameRequest = {
  seed: string;
};

/** 建一局；跳转由调用方决定。 */
export type CreateGameHandler = (input: CreateGameRequest) => Promise<void>;

export type ContinuePageData = {
  /** `undefined` 表示还没读到。 */
  games?: EntryGameSummary[];
  gamesError?: string;
};

export type ContinueHandler = (game: EntryGameSummary) => void;

export type EntrySnapshot = {
  snapshotId: string;
  createdAt: string;
  action: string | null;
  dbVersion: number | null;
  contentVersion: string | null;
  parts: number;
};

export type LoadPageData =
  | {
      step: "pick-game";
      games?: EntryGameSummary[];
      gamesError?: string;
    }
  | {
      step: "pick-snapshot";
      game: EntryGameSummary;
      snapshots?: EntrySnapshot[];
      snapshotsError?: string;
    };

export type ChooseGameHandler = (game: EntryGameSummary) => void;

export type RestoreSnapshotRequest = {
  game: EntryGameSummary;
  snapshot: EntrySnapshot;
};

export type RestoreSnapshotHandler = (input: RestoreSnapshotRequest) => Promise<void>;

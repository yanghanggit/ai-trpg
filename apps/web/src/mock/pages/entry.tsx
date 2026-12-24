import ContinuePage from "../../pages/entry/ContinuePage";
import LoadPage from "../../pages/entry/LoadPage";
import LobbyPage from "../../pages/entry/LobbyPage";
import LoginPage from "../../pages/entry/LoginPage";
import NewGamePage from "../../pages/entry/NewGamePage";
import { defineMockPage } from "../defineMockPage";
import {
  type ContinueMockState,
  continueFixtures,
  type LoadMockState,
  type LobbyMockState,
  type LoginMockState,
  loadFixtures,
  lobbyFixtures,
  loginFixtures,
  type NewGameMockState,
  newGameFixtures,
} from "../fixtures/entry";

/** mock 操作不触网，也不跳局内。 */
const noop = async () => undefined;
const never = () => new Promise<void>(() => undefined);

export const entryLoginMock = defineMockPage<LoginMockState>({
  key: "entry-auth",
  title: "入口 · 身份确认",
  page: "entry",
  note: "Layer 1：登录确认玩家身份；mock 不连服务端，按登录留在原地",
  states: loginFixtures,
  notes: {
    ready: "登录表单：输入账号与口令",
    loginError: "登录失败：按登录后显示错误，身份仍停在登录页",
    loginPending: "登录提交中：按登录后按钮保持禁用",
  },
  render: (state) => (
    <LoginPage
      data={loginFixtures[state]}
      onSubmit={
        state === "loginError"
          ? async () => {
              throw new Error("用户名或密码不正确");
            }
          : state === "loginPending"
            ? never
            : noop
      }
    />
  ),
});

export const entryLobbyMock = defineMockPage<LobbyMockState>({
  key: "entry-lobby",
  title: "入口 · 玩家大厅",
  page: "entry",
  note: "Layer 2：新游戏、继续游戏、读取旧存档、退出登录；四个入口都不跳局内",
  states: lobbyFixtures,
  notes: {
    ready: "身份已确认：四个入口都可用",
    exitError: "退出失败：按退出登录后显示错误并留在原地",
  },
  render: (state) => (
    <LobbyPage
      {...lobbyFixtures[state]}
      onNewGame={() => undefined}
      onContinue={() => undefined}
      onLoad={() => undefined}
      onExit={
        state === "exitError"
          ? async () => {
              throw new Error("退出登录失败");
            }
          : noop
      }
    />
  ),
});

export const entryNewMock = defineMockPage<NewGameMockState>({
  key: "entry-new",
  title: "入口 · 开始新游戏",
  page: "entry",
  note: "Layer 3：选内容包开新局；mock 中按创建新局并开始留在本页",
  states: newGameFixtures,
  notes: {
    ready: "内容包可选：选好后创建新局并开始",
    noPacks: "没有可选内容包：下拉与开始键禁用",
    packsError: "读内容包失败：错误显示在事实表里，开始键禁用",
    createError: "建局失败：按创建新局并开始后显示错误，留在本页",
    createPending: "建局中：按创建新局并开始后按钮保持禁用",
  },
  render: (state) => (
    <NewGamePage
      data={newGameFixtures[state]}
      onBack={() => undefined}
      onCreate={
        state === "createError"
          ? async () => {
              throw new Error("内容包不可用");
            }
          : state === "createPending"
            ? never
            : noop
      }
    />
  ),
});

export const entryContinueMock = defineMockPage<ContinueMockState>({
  key: "entry-continue",
  title: "入口 · 继续游戏",
  page: "entry",
  note: "Layer 3：从我的局里选一局；mock 中按继续留在本页",
  states: continueFixtures,
  notes: {
    loading: "读取我的局列表",
    ready: "有可继续的局：每行一个继续键",
    empty: "还没有可继续的局",
    loadError: "读取我的局失败：显示错误",
  },
  render: (state) => (
    <ContinuePage
      data={continueFixtures[state]}
      onBack={() => undefined}
      onContinue={() => undefined}
    />
  ),
});

export const entryLoadMock = defineMockPage<LoadMockState>({
  key: "entry-load",
  title: "入口 · 读取旧存档",
  page: "entry",
  note: "Layer 3：选局、选旧快照并确认；mock 中不读档、不跳局内",
  states: loadFixtures,
  notes: {
    pickGame: "先选一局：每行一个选择键",
    noGames: "还没有可读取存档的局",
    gamesError: "读取我的局失败：显示错误",
    loadingSnapshots: "选中局之后读取快照列表",
    pickSnapshot: "快照列表：选一份旧快照，再确认读取",
    noSnapshots: "这一局还没有快照",
    snapshotsError: "读取快照失败：显示错误",
    restoreError: "读档失败：选快照并确认后显示错误，留在本页",
    restorePending: "读档中：选快照并确认后按钮保持禁用",
  },
  render: (state) => (
    <LoadPage
      data={loadFixtures[state]}
      onBack={() => undefined}
      onChooseGame={() => undefined}
      onBackToGames={() => undefined}
      onRestore={
        state === "restoreError"
          ? async () => {
              throw new Error("这一局还有活跃作业在跑，等终态后再读档");
            }
          : state === "restorePending"
            ? never
            : noop
      }
    />
  ),
});

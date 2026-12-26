/**
 * 跨端共享的静态事实：服务标识、本地开发端口默认值、开发期身份名、玩家一回合的额度。
 *
 * 准入判据是「第一次请求之前两端必须一致」：需要出现在响应里的领域词表（属性名、
 * 道具大类这类文案）走契约下发，不要搬进来——判据与后果见 `docs/architecture.md`
 * 的「包职责」。
 *
 * 端口默认值只写在这里；`.env` 可以覆盖，但其它代码不得再出现字面量
 * （`pnpm lint` 会运行 scripts/check-ports.mjs 检查）。
 */

/**
 * 玩家一个回合的动作额度与单次认知上限：服务端校验读同一组数，所以唯一出处是这里，
 * `apps/server/src/game/kernel/limits.ts` 只转出。
 *
 * 客户端不再读它们：动作段的类别互斥由服务端校验，界面直接用一格草稿表达
 * （`turnDraft.planMove` / `planPickup` 互斥），不跟着这几个数算。
 */
export const MAX_NON_DIALOGUE_ACTIONS_PER_TURN = 1;

/**
 * 一轮最多提交的对话动作条数：`say` / `whisper` / `announce` / `call` 合计。
 * 对话独立成段，不占动作段名额，所以「走过去 + 说一句」是一个回合。
 */
export const MAX_DIALOGUE_ACTIONS_PER_TURN = 4;

/** 一轮（模型计划）或单次直写最多提交的认知条数：改名、路线与寻路失败合计。 */
export const MAX_COGNITION_PER_TURN = 8;

export const SERVICE_NAME = "ai-trpg-server";
export const APP_VERSION = "0.1.0";
export const API_VERSION = "v1";

/** 服务端监听端口的默认值。 */
export const DEFAULT_SERVER_PORT = 8787;

/** Web dev server 端口的默认值。 */
export const DEFAULT_WEB_PORT = 5373;

/** Mock 目录（页面 × 状态）的 dev server 端口默认值；与正式端分开进程。 */
export const DEFAULT_MOCK_PORT = 5374;

/** 管理后台的 dev server 端口默认值；只监听本机。 */
export const DEFAULT_ADMIN_PORT = 5375;

/** 本机 embedding 服务端口默认值；只监听回环地址。 */
export const DEFAULT_EMBEDDING_PORT = 8788;

/**
 * 开发期账号名与默认口令。
 *
 * `admin` 是运维；`developer` 是 CLI 的默认开发身份；`player` 是 web（含 mock）的普通用户账号。
 * 三个种子用户共用默认口令；名字必须两端一致，`.env` 可覆盖。
 */
export const DEFAULT_ADMIN_USERNAME = "admin";
export const DEFAULT_DEVELOPER_USERNAME = "developer";
export const DEFAULT_PLAYER_USERNAME = "player";
export const DEFAULT_DEV_PASSWORD = "123";

export function serverBaseUrl(port: number = DEFAULT_SERVER_PORT, host = "localhost"): string {
  return `http://${host}:${port}`;
}

export function webBaseUrl(port: number = DEFAULT_WEB_PORT, host = "localhost"): string {
  return `http://${host}:${port}`;
}

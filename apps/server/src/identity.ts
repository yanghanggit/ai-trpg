/**
 * 开发期身份与唯一的「谁是运维」判定。
 *
 * 三个种子用户：`developer` 是 CLI 默认身份，`player` 是 web 普通玩家，`admin` 是运维。
 * 运维判定暂时等价于用户名名单；真正的角色体系要等 `users.role` 落地。
 */

import {
  DEFAULT_ADMIN_USERNAME,
  DEFAULT_DEV_PASSWORD,
  DEFAULT_DEVELOPER_USERNAME,
  DEFAULT_PLAYER_USERNAME,
} from "@ai-trpg/shared";

/** 三个种子用户共用的开发期口令。 */
export const DEV_PASSWORD = DEFAULT_DEV_PASSWORD;

/** 默认开发身份：两个 CLI 缺省用它；web 与 mock 用 `player`。 */
export const DEVELOPER_USER = {
  id: "00000000-0000-4000-8000-000000000001",
  username: DEFAULT_DEVELOPER_USERNAME,
  displayName: "开发者",
} as const;

/** 运维身份：不拥有任何局，靠名单越过 owner 检查。 */
export const ADMIN_USER = {
  id: "00000000-0000-4000-8000-000000000002",
  username: DEFAULT_ADMIN_USERNAME,
  displayName: "运维",
} as const;

/** 普通玩家账号：web 与 mock 的玩家身份，只看自己名下的局。 */
export const PLAYER_USER = {
  id: "00000000-0000-4000-8000-000000000003",
  username: DEFAULT_PLAYER_USERNAME,
  displayName: "玩家",
} as const;

/** 开发环境要 seed 的三个身份；顺序不影响任何判定。 */
export const SEED_USERS = [ADMIN_USER, DEVELOPER_USER, PLAYER_USER] as const;

/** 运维名单。 */
export function isAdmin(username: string): boolean {
  return username === DEFAULT_ADMIN_USERNAME;
}

import type { EntryPageData } from "../../pages/entry/types";

/**
 * 入口页的可见状态。新增一个就必须补 fixture，类型会强制。
 *
 * 内容包在这里只是下拉里的几个值：入口页不跳局内，所以不必与局内 mock 里真有数据的
 * 那几个剧本对齐——想看某一局，从目录直接进那一屏。
 */
const packs = [
  "dark-fantasy:broken-bridge-inn",
  "dark-fantasy:bell-monastery",
  "dark-fantasy:crow-grave",
];

export const entryFixtures = {
  ready: {
    identity: { username: "developer", displayName: "开发者" },
    packs,
  },
  noPacks: {
    identity: { username: "developer", displayName: "开发者" },
    packs: [],
  },
  packsError: {
    identity: { username: "developer", displayName: "开发者" },
    packsError: "无法连接服务端，请确认服务已启动且地址正确",
  },
  unknownIdentity: {
    packs: ["dark-fantasy:crow-grave"],
  },
  /** 数据与 ready 相同，只是这个状态下的建局回调会失败。 */
  createError: {
    identity: { username: "developer", displayName: "开发者" },
    packs,
  },
} satisfies Record<string, EntryPageData>;

export type EntryMockState = keyof typeof entryFixtures;

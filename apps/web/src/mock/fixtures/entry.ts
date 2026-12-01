import type { EntryPageData } from "../../pages/entry/types";
import { mockPackNames } from "./game";

/**
 * 入口页的可见状态。新增一个就必须补 fixture，类型会强制。
 *
 * 内容包列表不在这里手写：它读 `mockPackNames`（mock 里真有数据的剧本），
 * 所以入口的下拉与局内能演的东西不会各说一套。
 */
export const entryFixtures = {
  ready: {
    identity: { username: "demo", displayName: "演示用户" },
    packs: mockPackNames,
  },
  noPacks: {
    identity: { username: "demo", displayName: "演示用户" },
    packs: [],
  },
  packsError: {
    identity: { username: "demo", displayName: "演示用户" },
    packsError: "无法连接服务端，请确认服务已启动且地址正确",
  },
  unknownIdentity: {
    packs: ["dark-fantasy:crow-grave"],
  },
  /** 数据与 ready 相同，只是这个状态下的建局回调会失败。 */
  createError: {
    identity: { username: "demo", displayName: "演示用户" },
    packs: mockPackNames,
  },
} satisfies Record<string, EntryPageData>;

export type EntryMockState = keyof typeof entryFixtures;

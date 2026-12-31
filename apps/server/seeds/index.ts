import type { ContentPack } from "../src/content-pack";
import { BELL_MONASTERY_WORLD, BROKEN_BRIDGE_INN_WORLD, CROW_GRAVE_WORLD } from "./dark-fantasy";
import { BELL_MONASTERY_KNOWLEDGE } from "./dark-fantasy/bell-monastery.knowledge";
import { BELL_MONASTERY_SPEECH_EXAMPLES } from "./dark-fantasy/bell-monastery.speech";
import {
  BROKEN_BRIDGE_INN_KNOWLEDGE,
  BROKEN_BRIDGE_INN_PERSONAL_KNOWLEDGE,
} from "./dark-fantasy/broken-bridge-inn.knowledge";
import { BROKEN_BRIDGE_INN_SPEECH_EXAMPLES } from "./dark-fantasy/broken-bridge-inn.speech";
import { CROW_GRAVE_KNOWLEDGE } from "./dark-fantasy/crow-grave.knowledge";
import { CROW_GRAVE_SPEECH_EXAMPLES } from "./dark-fantasy/crow-grave.speech";
import { WOODLAND_HUNTING_GROUND_WORLD } from "./hunting-fantasy";
import { WOODLAND_HUNTING_GROUND_KNOWLEDGE } from "./hunting-fantasy/woodland-hunting-ground.knowledge";
import { WOODLAND_HUNTING_GROUND_SPEECH_EXAMPLES } from "./hunting-fantasy/woodland-hunting-ground.speech";

/**
 * 显式内容注册表；CLI 通过名称选取，不在框架层写死故事路径。
 *
 * 一个条目 = 一个剧本（World + 与它 1:1 绑定的知识库），条目名统一写成
 * `<内容家族>:<剧本>`。`dark-fantasy` 是内容家族名，不是内容包：它下面的每个剧本各自注册，
 * 不把家族名当第一个剧本的别名——名称与目录结构保持同一套读法。
 */
export const CONTENT_PACKS = {
  "dark-fantasy:bell-monastery": {
    world: BELL_MONASTERY_WORLD,
    knowledge: BELL_MONASTERY_KNOWLEDGE,
    speechExamples: BELL_MONASTERY_SPEECH_EXAMPLES,
  },
  "dark-fantasy:crow-grave": {
    world: CROW_GRAVE_WORLD,
    knowledge: CROW_GRAVE_KNOWLEDGE,
    speechExamples: CROW_GRAVE_SPEECH_EXAMPLES,
  },
  "dark-fantasy:broken-bridge-inn": {
    world: BROKEN_BRIDGE_INN_WORLD,
    knowledge: BROKEN_BRIDGE_INN_KNOWLEDGE,
    personalKnowledge: BROKEN_BRIDGE_INN_PERSONAL_KNOWLEDGE,
    speechExamples: BROKEN_BRIDGE_INN_SPEECH_EXAMPLES,
  },
  "hunting-fantasy:woodland-hunting-ground": {
    world: WOODLAND_HUNTING_GROUND_WORLD,
    knowledge: WOODLAND_HUNTING_GROUND_KNOWLEDGE,
    speechExamples: WOODLAND_HUNTING_GROUND_SPEECH_EXAMPLES,
  },
} as const satisfies Record<string, ContentPack>;

/** 按名称读取内置内容包；未知名称直接报错。 */
export function getContentPack(name: string): ContentPack {
  const pack = CONTENT_PACKS[name as keyof typeof CONTENT_PACKS];
  if (!pack) {
    throw new Error(`未知内容包: ${name}；可用: ${Object.keys(CONTENT_PACKS).join(", ")}`);
  }
  return pack;
}

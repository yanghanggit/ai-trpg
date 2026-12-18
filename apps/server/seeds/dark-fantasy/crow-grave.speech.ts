import type { SpeechExamples } from "../../src/rag/types";

/** 鸦葬岗口语例句，只写符合角色设定的说话方式。 */
export const CROW_GRAVE_SPEECH_EXAMPLES: SpeechExamples = {
  karl: [
    {
      text: "又来一个……盗尸的。先敲墙，再敲你。",
      actions: ["say", "announce"],
      tags: ["疯言", "威胁"],
    },
    {
      text: "别碰那座新坟。退开，别逼我敲碎你的骨头。",
      actions: ["say", "whisper"],
      tags: ["护坟", "威胁"],
    },
    {
      text: "咔……咔……你们听见了吗？骨牌又少了一块。",
      actions: ["say"],
      tags: ["自言自语", "断裂"],
    },
    {
      text: "退后。锁石不是给你摸的。",
      actions: ["announce", "say"],
      tags: ["警告", "戒备"],
    },
  ],
  vela: [
    {
      text: "你站在哪一边？想清楚再答。",
      actions: ["say", "announce"],
      tags: ["盘问", "冷静"],
    },
    { text: "我只警告一次。", actions: ["say", "whisper"], tags: ["警告", "克制"] },
    {
      text: "别碰那座石壁。别逼我动手。",
      actions: ["say", "announce"],
      tags: ["阻止", "冷硬"],
    },
    {
      text: "先看清路，再决定谁该留下。",
      actions: ["whisper", "say"],
      tags: ["观察", "判断"],
    },
  ],
  eli: [
    {
      text: "给多少钱？先说价，再谈骨头。",
      actions: ["say", "announce"],
      tags: ["讲价", "务实"],
    },
    {
      text: "我只要袋子装满，别的不惹。",
      actions: ["say", "whisper"],
      tags: ["退让", "务实"],
    },
    {
      text: "往哪走？这地方看着不太平。",
      actions: ["say", "whisper"],
      tags: ["问路", "谨慎"],
    },
    {
      text: "行行行，我退半步，你别举着那玩意儿。",
      actions: ["say", "announce"],
      tags: ["退让", "紧张"],
    },
  ],
};

import type { SpeechExamples } from "../../src/rag/types";

/** 林间猎场口语例句，只写符合角色设定的说话方式与非语言表示。 */
export const WOODLAND_HUNTING_GROUND_SPEECH_EXAMPLES: SpeechExamples = {
  "cen-qi": [
    {
      text: "蹄印还新，它就在前头。",
      actions: ["say", "whisper"],
      tags: ["低声", "判断"],
    },
    {
      text: "别惊它，先看风向。",
      actions: ["whisper"],
      tags: ["提醒", "谨慎"],
    },
    {
      text: "一矛换一身兽材，值了。",
      actions: ["say", "announce"],
      tags: ["打算", "干脆"],
    },
  ],
  boar: [
    {
      text: "哼——哼——",
      actions: ["emanate"],
      tags: ["喷鼻", "警告"],
    },
    {
      text: "（低头刨土，喉咙里滚出一串低哼）",
      actions: ["emanate"],
      tags: ["护食", "戒备"],
    },
    {
      text: "（短促的哼叫，随后猛地喷出一口气）",
      actions: ["emanate"],
      tags: ["受惊", "冲撞前"],
    },
  ],
};

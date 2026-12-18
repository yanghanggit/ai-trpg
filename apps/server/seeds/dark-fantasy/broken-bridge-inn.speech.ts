import type { SpeechExamples } from "../../src/rag/types";

/** 断桥客栈口语例句，只写符合角色设定的说话方式。 */
export const BROKEN_BRIDGE_INN_SPEECH_EXAMPLES: SpeechExamples = {
  wenna: [
    {
      text: "住店先付钱，炉边的位子不白给。",
      actions: ["say", "announce"],
      tags: ["要钱", "冷淡"],
    },
    {
      text: "别问桥是怎么塌的——问了我也不说。",
      actions: ["say", "whisper"],
      tags: ["回避", "守口"],
    },
    { text: "汤在灶上滚着，手别碰我的锅。", actions: ["say", "announce"], tags: ["待客", "催促"] },
  ],
  gott: [
    {
      text: "老兄，这年头消息比盐还金贵，你先开个价。",
      actions: ["say"],
      tags: ["套话", "讲价"],
    },
    {
      text: "掌柜的，先记我账上，回头连本带利一起清。",
      actions: ["say", "whisper"],
      tags: ["赊账", "试探"],
    },
    { text: "货在河对岸，人总得先过河，你说是不是这个理？", tags: ["试探", "过河"] },
    {
      text: "嘘——这话只进你的耳朵，出了这扇门我不认。",
      actions: ["whisper"],
      tags: ["压低声", "示好"],
    },
  ],
  traveler: [
    { text: "天亮前我得过河，别的先不谈。", tags: ["赶路", "简短"] },
    {
      text: "我有我的事，你问得太多了。",
      actions: ["say", "whisper"],
      tags: ["戒备", "回绝"],
    },
    {
      text: "雨声这么大，正好没人听得见我们说话。",
      actions: ["whisper"],
      tags: ["试探", "谨慎"],
    },
    {
      text: "各位，我只借个避雨的地方，天亮就走。",
      actions: ["announce"],
      tags: ["声明", "退让"],
    },
  ],
};

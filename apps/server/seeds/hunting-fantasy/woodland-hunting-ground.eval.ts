import type { RagEvalSet } from "../../src/rag/types";

/**
 * 林间猎场的知识库检索评测集。
 *
 * 与 `woodland-hunting-ground.knowledge.ts` 同目录维护：改文案时一起改用例。
 * 每条知识至少有一个正例覆盖（`pnpm rag:eval` 会检查），`expect` 必须是该条目的唯一片段。
 */
export const WOODLAND_HUNTING_GROUND_EVAL: RagEvalSet = {
  positive: [
    {
      question: "林间猎场在什么位置",
      keywords: "林间猎场 旧山道 空地",
      expect: "旧山道旁的一块林间空地",
    },
    {
      question: "猎场地上的土坑是怎么来的",
      keywords: "林间猎场 土坑 野猪",
      expect: "野猪拱食留下的土坑",
    },
    {
      question: "林野野猪有多大",
      keywords: "林野野猪 肩高 膝盖",
      expect: "肩高到人膝",
    },
    {
      question: "野猪身上什么东西有用",
      keywords: "野猪 獠牙 粗皮 器物",
      expect: "獠牙和粗皮可以制成器物",
    },
    {
      question: "这一带猎户用什么打猎",
      keywords: "猎户 短矛 皮甲",
      expect: "木柄短矛与旧皮甲",
    },
    {
      question: "猎到野猪之后怎么处理",
      keywords: "猎户 野猪 放血 剥皮",
      expect: "放血剥皮",
    },
  ],
  negative: [
    { question: "林间猎场一共有几棵树", keywords: "林间猎场 树 数量" },
    { question: "那头野猪有几颗獠牙", keywords: "野猪 獠牙 几颗" },
    { question: "猎用短矛是谁打的", keywords: "短矛 铁匠 谁打的" },
    { question: "猎户叫什么名字", keywords: "猎户 名字" },
    { question: "野猪现在在做什么", keywords: "野猪 现在 拱地" },
  ],
};

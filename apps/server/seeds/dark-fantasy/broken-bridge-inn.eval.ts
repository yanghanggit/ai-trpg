import type { RagEvalSet } from "../../src/rag/types";

/**
 * 断桥客栈的知识库检索评测集。
 *
 * 与 `broken-bridge-inn.knowledge.ts` 同目录维护：改文案时一起改用例。
 * 每条知识至少有一个正例覆盖（`pnpm rag:eval` 会检查），`expect` 必须是该条目的唯一片段。
 */
export const BROKEN_BRIDGE_INN_EVAL: RagEvalSet = {
  positive: [
    {
      question: "断桥客栈在哪里",
      keywords: "断桥客栈 河谷 桥北",
      expect: "桥北最后一间还开着门的客栈",
    },
    {
      question: "断桥客栈的炉厅夜里能待吗",
      keywords: "断桥客栈 炉厅 火 天亮",
      expect: "整夜烧着火",
    },
    {
      question: "楼上的客房还能住人吗",
      keywords: "断桥客栈 楼上 客房",
      expect: "楼上客房已经封死",
    },
    {
      question: "断桥为什么叫断桥",
      keywords: "断桥 石墩 桥面",
      expect: "中间一段桥面",
    },
    {
      question: "过河要绕多久的山路",
      keywords: "断桥 过河 山路 浅滩",
      expect: "绕两天的山路",
    },
    {
      question: "河谷的雨季在什么时候",
      keywords: "河谷 雨季 秋末",
      expect: "雨季在秋末",
    },
    {
      question: "往北走两天是什么地方",
      keywords: "断桥 往北 灰墙镇",
      expect: "往北走两天",
    },
    {
      question: "黑疖病时客栈做什么",
      keywords: "黑疖病 客栈 尸体",
      expect: "替他们烧过尸体",
    },
    {
      question: "断桥之后盐价为什么涨了",
      keywords: "盐 河谷 断桥",
      expect: "盐价涨了",
    },
  ],
  negative: [
    { question: "温娜为什么锯断桥桩", keywords: "温娜 桥桩 锯断" },
    { question: "戈特的骡子在哪里", keywords: "戈特 骡子 南岸" },
    { question: "披斗篷的旅人在等谁", keywords: "旅人 等 谁" },
    { question: "柜台下的陶罐里装的是什么", keywords: "柜台 陶罐" },
    { question: "炉厅里现在坐着几个人", keywords: "炉厅 现在 几个人" },
    { question: "账本最后一页写着谁的名字", keywords: "账本 最后一页 名字" },
  ],
  personal: {
    wenna: {
      positive: [
        {
          question: "瘟疫那年桥是怎么断的",
          keywords: "桥桩 锯断 那夜",
          expect: "趁夜锯断了桥桩",
        },
        {
          question: "你后悔锯断桥桩吗",
          keywords: "桥桩 后悔 不提",
          expect: "不后悔锯断桥桩",
        },
        {
          question: "你的丈夫和帮工怎么死的",
          keywords: "丈夫 帮工 病死",
          expect: "丈夫和两个帮工先后病死",
        },
        {
          question: "丈夫和帮工的尸体怎么处理的",
          keywords: "丈夫 帮工 后院 烧",
          expect: "一把火烧了三天",
        },
        {
          question: "账本最后一页记着什么",
          keywords: "账本 最后一页 名字",
          expect: "那两个人的名字",
        },
        {
          question: "桥断了以后客栈怎么撑下来",
          keywords: "客栈 房钱 添柴",
          expect: "靠每天添柴",
        },
      ],
      negative: [
        { question: "戈特的骡子押给了谁", keywords: "骡子 盐仓 押" },
        { question: "旅人在等谁", keywords: "旅人 等 谁" },
        { question: "柜台下的陶罐里装的是什么", keywords: "柜台 陶罐" },
      ],
    },
    gott: {
      positive: [
        {
          question: "你的骡子去哪了",
          keywords: "骡子 盐仓 抵押",
          expect: "把骡子押给了南岸的盐仓",
        },
        {
          question: "你对别人怎么说骡子和货",
          keywords: "骡子 货 大雨 南岸",
          expect: "大雨把骡子和货困在了南岸",
        },
        {
          question: "你的盐里掺了什么",
          keywords: "盐 石粉 验货",
          expect: "一袋掺了石粉",
        },
        {
          question: "盐价涨了多少回",
          keywords: "盐价 涨 倒手",
          expect: "盐价涨了三回",
        },
      ],
      negative: [
        { question: "温娜为什么锯断桥桩", keywords: "温娜 桥桩 锯断" },
        { question: "旅人在等谁", keywords: "旅人 等 谁" },
        { question: "炉厅里现在坐着几个人", keywords: "炉厅 现在 几个人" },
      ],
    },
    traveler: {
      positive: [
        {
          question: "你要等的人是谁",
          keywords: "等的人 朋友 送出河谷",
          expect: "把你送出河谷的人",
        },
        {
          question: "约好的人什么时候来接你",
          keywords: "天亮前 桥北 接你",
          expect: "天亮前在桥北接你",
        },
        {
          question: "他答应带上什么",
          keywords: "扣下 东西 带上",
          expect: "带上你被扣下的东西",
        },
        {
          question: "你从哪里来",
          keywords: "南边 夜路 旧衣服",
          expect: "你从南边来",
        },
        {
          question: "你告诉别人你的名字了吗",
          keywords: "名字 不打算说",
          expect: "没有告诉任何人你的名字",
        },
      ],
      negative: [
        { question: "温娜的账本最后一页写着谁", keywords: "账本 最后一页 谁" },
        { question: "戈特的盐里掺了什么", keywords: "盐 石粉 掺" },
        { question: "断桥是什么时候塌的", keywords: "断桥 塌 时间" },
      ],
    },
  },
};

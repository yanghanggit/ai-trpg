import type { SpeechExamples } from "../../src/rag/types";

/** 枯钟修道院口语例句；动物只写其能发出的声音与动作。 */
export const BELL_MONASTERY_SPEECH_EXAMPLES: SpeechExamples = {
  odric: [
    {
      text: "站住。先说来路，再说你要做什么。",
      actions: ["say", "announce"],
      tags: ["盘问", "戒备"],
    },
    { text: "这里埋的是他们，脚下留神。", actions: ["say", "announce"], tags: ["守墓", "警告"] },
    { text: "钥匙不在你该问的地方。", actions: ["say", "whisper"], tags: ["回绝", "守口"] },
    { text: "退回去，手离开土。", actions: ["announce", "say"], tags: ["驱赶", "警告"] },
  ],
  cinder: [
    {
      text: "（低吼）喉咙里滚出一串闷响，前爪抓地，尾巴绷得笔直。",
      actions: ["emanate"],
      tags: ["低吼", "戒备"],
    },
    {
      text: "（示警）朝身后偏了偏头，喉间压着一声短促的响鼻。",
      actions: ["emanate"],
      tags: ["示警", "守主"],
    },
    {
      text: "（呜咽）耳朵向后贴紧，嗓子里挤出一声很低的呜咽。",
      actions: ["emanate"],
      tags: ["畏惧", "退让"],
    },
    {
      text: "（护主）身子往旁边一横，挡在前面，龇起上唇却不先扑。",
      actions: ["emanate"],
      tags: ["护主", "对峙"],
    },
  ],
  "bad-luck": [
    {
      text: "（惊叫）猛地缩成一团，发出一声又尖又短的吱叫，转身就往缝里钻。",
      actions: ["emanate"],
      tags: ["惊惧", "逃跑"],
    },
    {
      text: "（试探）贴着墙根停住，鼻尖一抽一抽地嗅，尾巴尖轻轻扫过地面。",
      actions: ["emanate"],
      tags: ["试探", "警惕"],
    },
    {
      text: "（报信）连滚带爬地朝地窖方向跑，边跑边发出急促的吱吱声。",
      actions: ["emanate"],
      tags: ["报信", "慌乱"],
    },
    {
      text: "（磨牙）伏在暗处磨了磨牙，从喉咙里挤出一声细细的威胁。",
      actions: ["emanate"],
      tags: ["威吓", "壮胆"],
    },
    {
      text: "（对同族）贴着鼠洞压低声音说：别出声，厅里有活物。",
      actions: ["whisper"],
      tags: ["密语", "报信"],
    },
  ],
  nameless: [
    {
      text: "我记得石灰，不记得自己的名字。",
      actions: ["say", "whisper"],
      tags: ["自省", "迟疑"],
    },
    {
      text: "先别动手，我只想知道这是哪里。",
      actions: ["say", "announce"],
      tags: ["谈判", "谨慎"],
    },
    {
      text: "你手里的东西，比你的话可信。",
      actions: ["say", "whisper"],
      tags: ["试探", "观察"],
    },
    {
      text: "这声音……我记得，又不记得了。",
      actions: ["whisper", "say"],
      tags: ["回忆", "迟疑"],
    },
  ],
  "rat-king": [
    {
      text: "（低吼）喉咙深处滚出一声闷雷似的低吼，胡须向两侧张开，前爪抠进地面。",
      actions: ["emanate"],
      tags: ["威慑", "怒"],
    },
    {
      text: "（磨牙）把尖牙磨得咯咯作响，粗尾重重拍在地上，逼对方后退。",
      actions: ["emanate"],
      tags: ["驱赶", "威慑"],
    },
    {
      text: "（扑杀）后腿一蹬，整个身子压上去，嘴里爆出一声撕裂般的尖叫。",
      actions: ["emanate"],
      tags: ["猎杀", "暴怒"],
    },
    {
      text: "（护崽）鼻尖碰了碰身边的幼崽，喉咙里的低吼立刻压低，尾巴把幼崽往身后拢。",
      actions: ["emanate"],
      tags: ["护崽", "收敛"],
    },
    {
      text: "（对同族）把声音压成低沉的命令：堵住门口，别让它们跑了。",
      actions: ["whisper"],
      tags: ["密语", "命令"],
    },
  ],
};

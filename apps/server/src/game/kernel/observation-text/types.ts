import type { MemoryKind } from "../../memory/kinds";
import type { CommunicationKind, ItemEventKind } from "../actor-action";
import type { HitAction } from "../affixes";
import type { MessageAudience } from "../audience";
import type { EquipmentSlot } from "../item-kinds";
import type { ObservationTemplate } from "../observation-template";

/**
 * 观察与伤害文案的输入/输出形状：纯数据，不含任何渲染。
 *
 * 两条约定写在这里，免得每个 renderer 各说一遍：
 * - 观察回答「谁看到了什么」，metadata 只带当事人与舞台标识，不带规则数值；
 * - 观察对象的投影只带 id（见 `ActorRef` / `StageRef`），名字必须由 `AddressLookup` 渲染。
 */

/**
 * 观察类记忆消息的 metadata。
 *
 * 观察回答「谁看到了什么」，因此只带当事人与舞台标识，不带规则数值：
 * 剩余生命这类数值只写进公共事件、舞台记忆与当事人自己的观察文本。
 */
export type ObservationMetadata = {
  /** 记忆类别，取 `MEMORY_KINDS` 里的观察类值。 */
  kind: MemoryKind;
  /** 原始事件的受众；沟通观察会写，供快照阅读。 */
  visibility?: MessageAudience;
  /** 沟通观察的具体事件类型：say / whisper / announce / call。 */
  communicationKind?: CommunicationKind;
  /** 沟通观察里真正说出口的台词；供审计定位，渲染时仍以 content 为准。 */
  dialogue?: string;
  stageId?: string;
  actorId?: string;
  sourceActorId?: string;
  initiatorActorId?: string;
  targetActorId?: string;
  itemName?: string;
  /** 一次动作取走多件道具时用（目前只有搜刮尸体）。 */
  itemNames?: readonly string[];
  /** 换装变化的槽位；不记道具名。 */
  equipmentSlots?: readonly EquipmentSlot[];
  affixName?: string;
  targetStageId?: string;
  targetStageName?: string;
  /** 拾取发生的容器类型（区域 / 通路）与名字。 */
  targetContainerKind?: "zone" | "gate";
  targetContainerName?: string;
  /** 被作用的布景道具名（use / fit 指向 scenery 时）。 */
  targetItem?: string;
  /** 普通移动的出口：本端通路的稳定 key 与当时名字。 */
  fromGateKey?: string;
  fromGateName?: string;
  /** 普通移动的入口：到达地通路的稳定 key 与当时名字。 */
  toGateKey?: string;
  toGateName?: string;
  /** 这次施予的状态效果名；`targetActorId` 是它的宿主。 */
  statusEffectName?: string;
  /** 状态效果的变化：`added` 新落上，`refreshed` 只刷新了时长，`removed` 已经离场。 */
  statusEffectChange?: "added" | "refreshed" | "removed";
};

/** stage 自己记忆里的舞台事件：`kind` 与 `stageId` 由写入方固定，调用方只说明事件类别。 */
export type StageEventMetadata = Omit<ObservationMetadata, "kind" | "visibility" | "stageId"> & {
  eventKind: string;
};

/**
 * 观察对象的最小投影：只带 id。
 *
 * 观察文本里的名字必须由 `AddressLookup` 渲染；这里不提供 name，
 * 新写的 renderer 想拼真名会在类型层直接编译失败。
 */
export type ActorRef = { id: string };

/** 舞台的最小投影：`id` 进 metadata，`name` 进文案。 */
export type StageRef = { id: string; name: string };

/** 一次观察的落账内容：文本与结构化标注一起写进同一条 memory 消息。 */
export type ObservationView = { content: string; metadata: ObservationMetadata };

export type ObservationTarget =
  | { kind: "actor"; actorId: string }
  | { kind: "scenery"; name: string };

/** 观察模板写成的一条观察：分段模板与当事人；引用段由渲染器按观察者填。 */
export type TemplatedObservation = {
  affixName: string;
  sourceActorId: string;
  target?: ObservationTarget;
  template: ObservationTemplate;
};

/**
 * 沟通观察的输入。
 *
 * 成员与同舞台沟通动作对应：除公开宣告外都必须指定目标，
 * 「say 忘了带目标」在这里是不能表示的状态，因此不需要运行期校验。
 * 跨舞台的 `call` 不经过舞台广播，单独用 `CallObservation`。
 */
export type CommunicationObservation = { source: ActorRef; message: string } & (
  | { kind: Exclude<CommunicationKind, "announce" | "call">; target: ActorRef }
  | { kind: "announce" }
);

/** 非语言公开表示：无目标，只写发出者与可见可闻的表现。 */
export type EmanateObservation = { source: ActorRef; message: string };

/** 跨舞台传音只写给目标；发起人不在结构里，只能由台词自己披露。 */
export type CallObservation = {
  target: ActorRef;
  message: string;
};

/**
 * 查看他人随身道具的观察输入。
 *
 * 清单只回给查看者自己的行动事实；目标与旁观者看到的只是「有人在翻看」，
 * 所以这条观察不带任何道具名。
 */
export type ExamineObservation = { actor: ActorRef; target: ActorRef; concealed: boolean };

/**
 * 换装观察的输入：只给槽位与装备/卸下，不给道具名。
 */
export type WearObservation = {
  actor: ActorRef;
  changes: readonly { slot: EquipmentSlot; action: "equip" | "unequip" }[];
};

/**
 * 道具观察的输入。
 *
 * 成员与 `ItemEventKind` 对应：`target` 的有无由动作本身决定，不交给调用方记，
 * 于是文案里不再有「某人」这类兜底。
 */
export type ItemObservation = { actor: ActorRef } & (
  | { event: Extract<ItemEventKind, "steal" | "give">; itemName: string; target: ActorRef }
  | { event: "loot"; target: ActorRef; itemNames: readonly string[] }
  | {
      event: Extract<ItemEventKind, "use">;
      itemName: string;
      target?: ActorRef;
      targetStageName?: string;
      targetItem?: string;
    }
  | { event: "fit"; itemName: string; targetItem: string }
  | { event: "pickup"; itemName: string; containerKind: "zone" | "gate"; containerName: string }
);

/**
 * 伤害观察的输入：数值由结算方给出，文案只负责按行动与视角取舍。
 *
 * `strike` / `cleave` / `brawl` / `use` 都会造成伤害，但不是同一件事：标题与措词一律跟着动作走。
 */
export type DamageObservation = {
  action: HitAction;
  initiator: ActorRef;
  target: ActorRef & { maxHp: number };
  /** 本次动作用到的道具名；`strike` 必填，`use` 省略表示空手。 */
  itemName?: string;
  /** 词缀追加的伤害；默认效果省略。 */
  via?: "affix";
  damage: number;
  remainingHp: number;
};

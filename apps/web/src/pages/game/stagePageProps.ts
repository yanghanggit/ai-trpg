import type { ReactNode } from "react";
import type { ApiFailure } from "../../api/describeApiError";
import type { EventDisplayMode } from "../../features/events/eventContext";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import type { GameMessage } from "../../features/games/useGameMessages";
import type { GameView } from "../../features/games/useGameView";
import type { StageRoster } from "../../features/games/useStageRoster";
import type { Round } from "../../features/round/useRound";
import type {
  DialogueKind,
  DraftDialogue,
  DraftMove,
  DraftPickup,
  TurnDraft,
} from "../../features/turns/turnDraft";

/** 舞台页的对外接口：页面只吃投影与回调，取数与编排在外面。 */
export type StagePageProps = {
  view: GameView;
  /** 「记录」的内容由外层注入；关闭动作由页面自己管，所以要带回 `onClose`。 */
  renderHistory: (args: { slug: string; onClose: () => void }) => ReactNode;
  /** 「可用动作」的内容由外层注入：页面只负责开与关，不在这里接提交。 */
  renderActions: (args: { onClose: () => void }) => ReactNode;
  /** 「存档」的内容由外层注入。 */
  renderSaves?: (args: { onClose: () => void }) => ReactNode;
  /** 此刻能用的动作：动作牌的来源。没读到就没有动作牌。 */
  actions?: ViewerAction[];
  /** 顶上的一条提示；内容由外层决定，页面只留位置。 */
  notice?: ReactNode;
  /** 当前行动轮：播放键的字与穿脱的锁定读它。 */
  round?: Round | null;
  play?: StagePlay;
  equipment?: StageEquipment;
  /**
   * 这一回合攒下的整份草稿。页面只读它：键上的字与提交体都由 `describePlan` /
   * `toRequest` 算，与 `useTurnPlay` 读同一份，不在这里各推一遍。
   */
  draft?: TurnDraft;
  /** 松手落进卡槽写一趟，落到空地收回。 */
  planMove?: (target: DraftMove | null) => void;
  /** 拾取牌落到区域或通路里的道具上写一条，`null` 是撤回。 */
  planPickup?: (target: DraftPickup | null) => void;
  /** 桌上那句宣告：放下写一条空的，写进去才是一句对话，`null` 是撤回。 */
  planAnnounce?: (message: string | null) => void;
  /** 桌上那一次发出：与宣告同格，`null` 是撤回。 */
  planEmanate?: (message: string | null) => void;
  /** 对话草稿的四条路：落一条、撤一条、整摞换目标、整摞撤回。 */
  dialogues?: StageDialogues;
  /** 直接记下或覆盖一个人的称呼；目标是签名序号。 */
  addIdentity?: (targetSignatureSeq: number, name: string) => void;
  /** 清掉这一回合还没交出去的草稿（移动、拾取、宣告、发出与对话）。「复位」用它。 */
  discardDraft?: () => void;
  /** 全舞台名单（`stage-map`）；不传就只显示称呼。 */
  roster?: readonly StageRoster[];
  /** 用名单里的真名替换称呼。 */
  revealNames?: boolean;
  /** 用名单里的真名替换没去过的舞台展示占位。 */
  revealStageNames?: boolean;
  /** NPC 的角色详情按主角的粒度画读数。 */
  npcFullInfo?: boolean;
  /** 世界地图是否也显示「回合顺位」；舞台上的入口始终在。 */
  showTurnOrderProjectionOnMap?: boolean;
  /** 事件弹窗的数据源：推进后新增的公共事件；不传就不弹。 */
  events?: StageEvents;
  /** 回合弹窗未撤时先压住事件弹窗。 */
  eventsSuspended?: boolean;
};

/** 事件弹窗的输入：全量或增量消息、历史基线，以及玩家视角还是上帝视角。 */
export type StageEvents = {
  messages: readonly GameMessage[];
  /** 序号不超过它的算历史，不重放；不传就以当前投影游标为基线。 */
  baseline?: number;
  /** 默认 `player`：按观看者收紧；`full` 是上帝视角全量。 */
  mode?: EventDisplayMode;
};

/** 播放键：按一下走一个人；编排在容器里跑。 */
export type StagePlay = { pending: boolean; onStep: () => void };

/**
 * 说话与耳语各一格：落到人身上写一条，写什么在面板里。
 *
 * 每条都按 `targetSignatureSeq` 挂在目标身上。
 */
export type StageDialogues = {
  plan: (dialogue: DraftDialogue) => void;
  unplan: (kind: DialogueKind) => void;
  retarget: (from: number, to: number) => void;
  unplanAt: (targetSignatureSeq: number) => void;
};

/** 换装草稿：每次点击只改服务器草稿并返回预览；确认时与普通回合一起交出去。 */
export type StageEquipment = {
  pending: boolean;
  /** 草稿相对真实穿戴有没有净变化；有净变化时这一回合走确认路径。 */
  changed?: boolean;
  /** 上一次提交失败的句子与类别：`rejected` 可点掉，`unavailable` 留到下次提交。 */
  error: ApiFailure | null;
  /** 收掉失败提示：错误挂在 mutation 上，页面只能请外层清。 */
  onDismissError: () => void;
  /** 能不能换装（读引擎的动作清单）；`undefined` = 清单还没到，不设门。 */
  allowed: { equip: boolean; unequip: boolean } | undefined;
  /** 穿上 / 脱下各是一次草稿命令，参数是道具序号；失败要抛，理由落在面板里。 */
  onEquip: (itemSeq: number) => void | Promise<void>;
  onUnequip: (itemSeq: number) => void | Promise<void>;
};

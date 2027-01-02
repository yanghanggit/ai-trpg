import { Fragment, type ReactNode } from "react";
import { hasOwnName } from "../../../features/games/actorName";
import { displayStageName, stageTargetLabel } from "../../../features/games/stageName";
import type { ViewerAction } from "../../../features/games/useAvailableActions";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf, TrueNames } from "../../../features/games/useStageRoster";
import type { Round } from "../../../features/round/useRound";
import type { DraftDialogue, DraftPickup } from "../../../features/turns/turnDraft";
import { actorLabel } from "../actors/actorLabel";
import NpcActorDetail from "../actors/NpcActorDetail";
import SelfActorDetail from "../actors/SelfActorDetail";
import { actionSourceOf, type Card } from "../deck/card";
import DeckDialog from "../deck/DeckDialog";
import type { useDeck } from "../deck/useDeck";
import ExitPanel from "../map/ExitPanel";
import GatePanel from "../panels/GatePanel";
import NamesPanel from "../panels/NamesPanel";
import StagePanel from "../panels/StagePanel";
import WorldPanel from "../panels/WorldPanel";
import ZonePanel from "../panels/ZonePanel";
import type { StageEquipment } from "../stagePageProps";
import ActionDialog from "./ActionDialog";
import AnnounceDialog from "./AnnounceDialog";
import Dialog from "./Dialog";
import DialogueDialog from "./DialogueDialog";
import DialogueListDialog from "./DialogueListDialog";
import EmanateDialog from "./EmanateDialog";
import ItemDialog from "./ItemDialog";
import MenuDialog, { type MenuChoice } from "./MenuDialog";
import RenameDialog from "./RenameDialog";
import SettingsDialog from "./SettingsDialog";
import StatusEffectDialog from "./StatusEffectDialog";
import TurnOrderProjectionDialog from "./TurnOrderProjectionDialog";
import { isLayerSheet, type Sheet, sheetOfCard } from "./useSheets";

type Item = GameView["viewer"]["items"][number];

/** 浮窗栈：`kind` 决定画哪一张；页面只把栈交进来。 */
export type StageSheetsProps = {
  sheets: Sheet[];
  view: GameView;
  round?: Round | null;
  equipment?: StageEquipment;
  deck: ReturnType<typeof useDeck>;
  /** 牌按 id 索引：手牌与牌库行里只存 id。 */
  cards: ReadonlyMap<string, Card>;
  /** 此刻能用的动作：动作牌与动作详情的来源。 */
  actions?: ViewerAction[];
  /** 换装与改名的门禁：这几句提示由页面算，浮窗只负责说。 */
  wear: {
    pending: boolean;
    blocked: boolean;
    wornReason: string | null;
    renameBlocked: string | null;
  };
  dragCard: Card | null;
  /** 草稿里正压着的那一项拾取，以及撤回来的路。 */
  pickup: { planned: DraftPickup | null; onUnplan?: () => void };
  /** 桌上那一句宣告：已写的、写不写得动，「确定」往哪儿写。 */
  announce: {
    message: string;
    blockedReason: string | null;
    onConfirm: (message: string) => void;
  };
  /** 桌上那张发出牌的内容与写入门禁。 */
  emanate: {
    message: string;
    blockedReason: string | null;
    onConfirm: (message: string) => void;
  };
  /** 对话草稿：各自挂在谁身上、写不写得动，以及「确定」往哪儿写。 */
  dialogues: {
    planned: readonly DraftDialogue[];
    blockedReason: string | null;
    onConfirm: (dialogue: DraftDialogue) => void;
  };
  onOpen: (sheet: Sheet) => void;
  onClose: () => void;
  onChooseMenu: (choice: MenuChoice) => void;
  renderSaves?: (args: { onClose: () => void }) => ReactNode;
  onUnequip: (item: Item) => void;
  renderActions: (args: { onClose: () => void }) => ReactNode;
  renderHistory: (args: { slug: string; onClose: () => void }) => ReactNode;
  addIdentity?: (targetSignatureSeq: number, name: string) => void | Promise<void>;
  /** 调试时用真名顶掉称呼；`null` 就是照投影写。 */
  trueNames?: TrueNames | null;
  /** 调试时用真名与序号顶掉没去过的舞台展示占位；`null` 就是照投影写。 */
  stageTrueNameOf?: StageTrueNameOf | null;
  /** NPC 的角色详情按主角的粒度画读数。 */
  npcFullInfo?: boolean;
};

export default function StageSheets({
  sheets,
  view,
  round,
  equipment,
  deck,
  cards,
  actions,
  wear,
  dragCard,
  pickup,
  announce,
  emanate,
  dialogues,
  onOpen,
  onClose,
  onChooseMenu,
  renderSaves,
  onUnequip,
  renderActions,
  renderHistory,
  addIdentity,
  trueNames = null,
  stageTrueNameOf = null,
  npcFullInfo = false,
}: StageSheetsProps) {
  const { stage, viewer } = view;
  const equipmentFailure = equipment?.error ?? null;

  function sheetOf(opened: Sheet): ReactNode {
    switch (opened.kind) {
      case "self":
        return (
          <SelfActorDetail
            view={view}
            activeItem={dragCard?.type === "item" ? dragCard.item : null}
            pending={wear.pending}
            blocked={wear.blocked}
            wornReason={wear.wornReason}
            error={equipmentFailure}
            // 身上的一件叠在角色详情上：关掉退回来还是这一层，不被顶掉。
            onOpenItem={(item) => onOpen({ kind: "item", name: item.name, from: "worn" })}
            onClose={onClose}
          />
        );
      case "item": {
        // 穿脱之后这一件换了读数：浮窗按名字重读，手里不留旧快照。
        // 舞台容器上的那件不在随身道具里，按 (容器, 名字) 回舞台上重读——拾走之后这里自然就没有了。
        const containers = opened.containerKind === "gate" ? stage.gates : stage.zones;
        const item =
          opened.from === "stage"
            ? containers
                .find((entry) => entry.key === opened.containerKey)
                ?.items.find((entry) => entry.name === opened.name)
            : opened.from === "npc"
              ? stage.actors
                  .find((entry) => entry.actorId === opened.actorId)
                  ?.sheet.items.find((entry) => entry.name === opened.name)
              : viewer.items.find((entry) => entry.name === opened.name);
        if (item === undefined) {
          return null;
        }
        // 只有牌库那一层是模态，其余都压在当前这一层之上。
        // 换装只在角色详情里做：手牌拖进立绘区是穿上，身上的卡拖回手牌是脱下。
        // 自己身上那件多一颗「卸下」：拖动是鼠标与触屏的路，键盘只剩这一颗。
        return (
          <ItemDialog
            item={item}
            onClose={onClose}
            layer={opened.from !== "deck"}
            modal={opened.from === "deck"}
            unequip={
              opened.from === "npc" || item.wornSlot === undefined || equipment === undefined
                ? undefined
                : { blockedReason: wear.wornReason, onPick: () => void onUnequip(item) }
            }
          />
        );
      }
      case "statusEffect": {
        const statusEffect = viewer.statusEffects.find((entry) => entry.key === opened.key);
        return statusEffect === undefined ? null : (
          <StatusEffectDialog statusEffect={statusEffect} onClose={onClose} />
        );
      }
      case "action": {
        const action = actions?.find((entry) => entry.kind === opened.actionKind);
        const source = action === undefined ? undefined : actionSourceOf(action, opened.sourceKey);
        if (action === undefined || source === undefined) {
          return null;
        }
        // 拾取这一格只有一条：写着就多一颗撤回的键，标签写清撤的是哪一件。
        const unplan =
          action.kind === "pickup" && pickup.planned !== null && pickup.onUnplan !== undefined
            ? {
                label: `撤回：拾起 ${pickup.planned.itemName}`,
                onPick: () => {
                  pickup.onUnplan?.();
                  onClose();
                },
              }
            : undefined;
        return <ActionDialog action={action} source={source} onClose={onClose} unplan={unplan} />;
      }
      case "announce": {
        return (
          <AnnounceDialog
            message={announce.message}
            stageName={displayStageName(stage.name)}
            // 公开说话：这一舞台上除自己以外的人，称呼照我认得的写。
            audience={stage.actors
              .filter((actor) => !actor.self)
              .map((actor) => actorLabel(actor, trueNames?.ofActor(actor.actorId)))}
            blockedReason={announce.blockedReason}
            onConfirm={(message) => {
              announce.onConfirm(message);
              onClose();
            }}
            onClose={onClose}
          />
        );
      }
      case "emanate": {
        return (
          <EmanateDialog
            message={emanate.message}
            stageName={displayStageName(stage.name)}
            // 发出：这一舞台上除自己以外的人都会察觉。
            audience={stage.actors
              .filter((actor) => !actor.self)
              .map((actor) => actorLabel(actor, trueNames?.ofActor(actor.actorId)))}
            blockedReason={emanate.blockedReason}
            onConfirm={(message) => {
              emanate.onConfirm(message);
              onClose();
            }}
            onClose={onClose}
          />
        );
      }
      case "dialogues": {
        const actor = stage.actors.find((entry) => entry.signatureSeq === opened.target);
        if (actor === undefined) {
          return null;
        }
        return (
          <DialogueListDialog
            targetLabel={actorLabel(actor, trueNames?.ofActor(actor.actorId))}
            dialogues={dialogues.planned.filter(
              (entry) => entry.targetSignatureSeq === opened.target,
            )}
            blockedReason={dialogues.blockedReason}
            onOpenOne={(kind) => onOpen({ kind: "dialogue", dialogueKind: kind })}
            onClose={onClose}
          />
        );
      }
      case "dialogue": {
        // 按 `kind` 重读：写完之后这一条才是新的那一句。
        const dialogue = dialogues.planned.find((entry) => entry.kind === opened.dialogueKind);
        const actor =
          dialogue === undefined
            ? undefined
            : stage.actors.find((entry) => entry.signatureSeq === dialogue.targetSignatureSeq);
        if (dialogue === undefined || actor === undefined) {
          return null;
        }
        return (
          <DialogueDialog
            kind={dialogue.kind}
            message={dialogue.message}
            targetLabel={actorLabel(actor, trueNames?.ofActor(actor.actorId))}
            blockedReason={dialogues.blockedReason}
            onConfirm={(message) => {
              dialogues.onConfirm({ ...dialogue, message });
              onClose();
            }}
            onClose={onClose}
          />
        );
      }
      case "npc": {
        const actor = stage.actors.find((entry) => entry.actorId === opened.actorId);
        return actor === undefined ? null : (
          <NpcActorDetail
            actor={actor}
            fullInfo={npcFullInfo}
            trueName={trueNames?.ofActor(actor.actorId) ?? null}
            renamed={hasOwnName(view.names, actor.signatureSeq)}
            renameBlocked={wear.renameBlocked}
            onRename={() => onOpen({ kind: "rename", actorId: actor.actorId })}
            onOpenItem={(item) =>
              onOpen({ kind: "item", name: item.name, from: "npc", actorId: actor.actorId })
            }
            onClose={onClose}
          />
        );
      }
      case "rename": {
        const actor = stage.actors.find((entry) => entry.actorId === opened.actorId);
        if (actor === undefined || addIdentity === undefined) {
          return null;
        }
        return (
          <RenameDialog
            actor={actor}
            onSubmit={(name) => {
              addIdentity(actor.signatureSeq, name);
              onClose();
            }}
            onClose={onClose}
          />
        );
      }
      case "names":
        return (
          <Dialog title="称呼" onClose={onClose}>
            <NamesPanel view={view} trueNameOf={trueNames?.ofSignatureSeq ?? null} />
          </Dialog>
        );
      case "turnOrderProjection":
        return (
          <TurnOrderProjectionDialog
            round={round ?? null}
            view={view}
            surface={opened.surface}
            trueNames={trueNames}
            trueStageNameOf={stageTrueNameOf}
            onClose={onClose}
          />
        );
      case "world":
        return (
          <Dialog title="基本世界信息" onClose={onClose}>
            <WorldPanel game={view.game} />
          </Dialog>
        );
      case "settings":
        return <SettingsDialog onClose={onClose} />;
      case "stage":
        return <StagePanel stage={view.stage} onClose={onClose} />;
      case "zone":
        return <ZonePanel zone={opened.zone} onClose={onClose} />;
      case "gate":
        return <GatePanel gate={opened.gate} trueStageNameOf={stageTrueNameOf} onClose={onClose} />;
      case "exit":
        return (
          <Dialog title={stageTargetLabel(opened.node)} onClose={onClose}>
            <ExitPanel node={opened.node} currentId={view.stage.id} />
          </Dialog>
        );
      case "act":
        // 可用动作读的是服务端那份清单：换装提交之后它自己会跟着重读。
        return renderActions({ onClose });
      case "menu":
        return <MenuDialog view={view} onClose={onClose} onChoose={onChooseMenu} />;
      case "saves":
        return renderSaves === undefined ? null : renderSaves({ onClose });
      case "deck":
        return (
          <DeckDialog
            cards={cards}
            rows={deck.rows}
            activeRow={deck.activeRow}
            onSelectRow={deck.setActiveRow}
            onReplace={deck.replace}
            onOpenCard={(card) => onOpen(sheetOfCard(card, "deck"))}
            onClose={onClose}
          />
        );
      case "history":
        return renderHistory({ slug: view.game.slug, onClose });
    }
  }

  return (
    <>
      {sheets.map((sheet, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 栈只在栈尾进出，层数就是稳定的身份
        <Fragment key={`${index}-${sheet.kind}`}>
          {isLayerSheet(sheet) && index < sheets.length - 1 ? null : sheetOf(sheet)}
        </Fragment>
      ))}
    </>
  );
}

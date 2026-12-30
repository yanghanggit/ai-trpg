import { setDebugDetails, useDebugDetails } from "../../../features/viewer/useDebugDetails";
import { setNpcFullInfo, useNpcFullInfo } from "../../../features/viewer/useNpcFullInfo";
import { setRevealNames, useRevealNames } from "../../../features/viewer/useRevealNames";
import {
  setRevealStageNames,
  useRevealStageNames,
} from "../../../features/viewer/useRevealStageNames";
import {
  setTurnOrderProjectionOnMap,
  useTurnOrderProjectionOnMap,
} from "../../../features/viewer/useTurnOrderProjectionOnMap";
import Dialog from "./Dialog";

/**
 * 系统设置：五条本地开关，都存浏览器本地偏好，默认关。
 */
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const debugDetails = useDebugDetails();
  const revealNames = useRevealNames();
  const revealStageNames = useRevealStageNames();
  const turnOrderProjectionOnMap = useTurnOrderProjectionOnMap();
  const npcFullInfo = useNpcFullInfo();

  return (
    <Dialog title="系统设置" onClose={onClose}>
      <ul className="settings">
        <Toggle
          checked={debugDetails}
          onChange={setDebugDetails}
          label="事件的调试明细"
          note="记录里每一条后面多一颗「调试」：点开是这条消息的原始数据。"
        />
        <Toggle
          checked={revealNames}
          onChange={setRevealNames}
          label="显示 NPC 真名"
          note="记录、事件弹窗、卡面与 NPC 面板改用世界里的真名；没有真名的照旧写称呼。"
        />
        <Toggle
          checked={revealStageNames}
          onChange={setRevealStageNames}
          label="显示没去过的舞台真名"
          note="通路、移动计划、世界地图、回合顺位、记录与事件弹窗改用世界里的舞台名；没去过的也写真名，关着只写「未探明地点」或「别处」。"
        />
        <Toggle
          checked={turnOrderProjectionOnMap}
          onChange={setTurnOrderProjectionOnMap}
          label="在世界地图显示回合顺位"
          note="世界地图画布右上角多一颗「回合顺位」：line 看全场一条线，lanes 看整棵树。"
        />
        <Toggle
          checked={npcFullInfo}
          onChange={setNpcFullInfo}
          label="NPC 角色详情显示完整信息"
          note="按主角的粒度画装备、生命、属性与状态效果，卡面上也画穿戴与状态数；关着只写名字、形态与外观。"
        />
      </ul>
    </Dialog>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  note,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  note: string;
}) {
  return (
    <li className="settings__row">
      <label className="settings__label">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          {label}
          <span className="settings__note">{note}</span>
        </span>
      </label>
    </li>
  );
}

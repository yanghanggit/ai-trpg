import { setDebugDetails, useDebugDetails } from "../../../features/viewer/useDebugDetails";
import { setRevealNames, useRevealNames } from "../../../features/viewer/useRevealNames";
import Dialog from "./Dialog";

/**
 * 系统设置：两条开发期开关，都存浏览器本地偏好，默认关。
 */
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const debugDetails = useDebugDetails();
  const revealNames = useRevealNames();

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
          note="卡面与 NPC 面板改用世界里的真名；没有真名的照旧写称呼。"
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

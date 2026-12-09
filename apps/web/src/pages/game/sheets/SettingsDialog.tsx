import { setDebugDetails, useDebugDetails } from "../../../features/viewer/useDebugDetails";
import Dialog from "./Dialog";

/**
 * 系统设置：目前只有一条「事件的调试明细」。
 *
 * 它是开发期开关，读的是浏览器本地偏好，所以关掉之后换个局也还是关着。
 */
export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const debugDetails = useDebugDetails();

  return (
    <Dialog title="系统设置" onClose={onClose}>
      <ul className="settings">
        <li className="settings__row">
          <label className="settings__label">
            <input
              type="checkbox"
              checked={debugDetails}
              onChange={(event) => setDebugDetails(event.target.checked)}
            />
            <span>
              事件的调试明细
              <span className="settings__note">
                记录里每一条后面多一颗「调试」：点开是这条消息的原始数据。
              </span>
            </span>
          </label>
        </li>
      </ul>
    </Dialog>
  );
}

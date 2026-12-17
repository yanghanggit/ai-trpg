import { useEffect, useRef } from "react";

/**
 * 有回合在跑的阻塞弹窗：原生 dialog 负责遮罩、顶层与焦点，按 ESC 不关闭。
 * 运行结束由调用方卸载。
 */
export default function TurnRunningDialog({ progress }: { progress: string }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) {
      return;
    }
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    return () => {
      if (dialog.open && typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="busy-dialog"
      aria-label="回合进行中"
      onCancel={(event) => {
        event.preventDefault();
      }}
    >
      <div className="busy-dialog__body">
        <span className="busy-dialog__spinner" aria-hidden="true" />
        <h2 className="busy-dialog__title">回合进行中</h2>
        <p className="busy-dialog__progress" role="status" aria-live="polite">
          {progress}
        </p>
        <p className="busy-dialog__hint">完成后会自动刷新</p>
      </div>
    </dialog>
  );
}

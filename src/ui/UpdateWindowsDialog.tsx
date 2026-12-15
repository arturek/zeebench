import { useLayoutEffect, useRef } from "react";

interface Props {
  count: number;
  onConfirm: (all: boolean) => void;
  onCancel: () => void;
}

export function UpdateWindowsDialog({ count, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="update-windows" aria-labelledby="update-title"
      aria-describedby="update-warning" onCancel={onCancel}>
      <h2 id="update-title">Which windows should reload?</h2>
      <p>{count} ZeeBench tabs or app windows need this update. Windows already up to date will stay open.</p>
      <p id="update-warning">Reloading discards unsaved work in each window you reload.</p>
      <div>
        <button type="button" className="primary" onClick={() => onConfirm(false)}>This window only</button>
        <button type="button" onClick={() => onConfirm(true)}>Reload all {count} windows</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </dialog>
  );
}

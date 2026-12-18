import { useCallback, useEffect, useRef, useState } from "react";

export const RING_DELAY_MS = 1500;
export const UNLOCK_MS = 3000;

interface Props {
  onUnlock: () => void;
}

/** Área invisível (canto superior esquerdo): segurar 3 s abre a área dos pais. */
export function HiddenParentHotspot({ onUnlock }: Props) {
  const [ring, setRing] = useState(false);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onUnlockRef = useRef(onUnlock);
  onUnlockRef.current = onUnlock;

  const cancel = useCallback(() => {
    if (ringTimer.current) clearTimeout(ringTimer.current);
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    ringTimer.current = null;
    unlockTimer.current = null;
    setRing(false);
  }, []);

  useEffect(() => cancel, [cancel]);

  const start = () => {
    cancel();
    ringTimer.current = setTimeout(() => setRing(true), RING_DELAY_MS);
    unlockTimer.current = setTimeout(() => {
      cancel();
      try {
        void Promise.resolve(document.exitFullscreen?.()).catch(() => {});
      } catch {
        /* sem fullscreen */
      }
      onUnlockRef.current();
    }, UNLOCK_MS);
  };

  return (
    <div
      data-testid="hidden-parent-hotspot"
      aria-hidden="true"
      className="fixed left-0 top-0 z-30 h-16 w-16 touch-none select-none"
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {ring && (
        <svg data-testid="hidden-parent-ring" viewBox="0 0 36 36" className="m-3 h-10 w-10 -rotate-90 opacity-70">
          <circle cx="18" cy="18" r="15" fill="none" stroke="rgb(255 255 255 / 0.2)" strokeWidth="3" />
          <circle cx="18" cy="18" r="15" fill="none" className="hp-ring-progress" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}

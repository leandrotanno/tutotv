import { useCallback, useEffect, useRef, useState } from "react";

export const UNLOCK_MS = 3000;

interface Props {
  onUnlock: () => void;
  /** Paleta: Dia usa Gruvbox Light; Noite/Dormir usam o tema escuro. */
  theme?: "day" | "night";
}

const PALETTE = {
  day: { button: "border-[#d5c4a1] bg-[#ebdbb2]/90 text-[#665c54] hover:bg-[#f2e5bc]", ring: "#b57614", track: "#d5c4a1" },
  night: { button: "border-white/30 bg-black/40 text-white/70 hover:bg-black/60", ring: "#ffd23f", track: "rgb(255 255 255 / 0.2)" },
} as const;

/** Botão redondo discreto (canto inferior esquerdo): segurar 3 s sai do fullscreen e abre o /admin. */
export function HiddenParentHotspot({ onUnlock, theme = "night" }: Props) {
  const [holding, setHolding] = useState(false);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onUnlockRef = useRef(onUnlock);
  onUnlockRef.current = onUnlock;
  const colors = PALETTE[theme];

  const cancel = useCallback(() => {
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    unlockTimer.current = null;
    setHolding(false);
  }, []);

  useEffect(() => cancel, [cancel]);

  const start = () => {
    cancel();
    setHolding(true);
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
    <button
      type="button"
      data-testid="hidden-parent-hotspot"
      data-theme={theme}
      aria-label="Painel dos pais: segure por 3 segundos"
      className={`fixed bottom-3 left-3 z-50 flex h-12 w-12 touch-none select-none items-center justify-center rounded-full border text-lg backdrop-blur-sm ${colors.button}`}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span aria-hidden="true">⚙</span>
      {holding && (
        <svg data-testid="hidden-parent-ring" viewBox="0 0 36 36" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90">
          <circle cx="18" cy="18" r="16" fill="none" stroke={colors.track} strokeWidth="2.5" />
          <circle
            cx="18"
            cy="18"
            r="16"
            fill="none"
            data-testid="hidden-parent-progress"
            className="hp-ring-progress"
            stroke={colors.ring}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      )}
    </button>
  );
}

import { formatClock } from "../lib/format";

interface Props {
  nowMs: number;
  timezone: string;
  /** Na Tela de Dormir o relógio fica suave, como relógio de cabeceira. */
  dim?: boolean;
  theme?: "day" | "night";
}

/** Relógio discreto HH:MM (24 h) no canto superior direito do container do vídeo. */
export function VideoClock({ nowMs, timezone, dim = false, theme = "night" }: Props) {
  const colors = theme === "day" ? "border border-[#d5c4a1] bg-[#fbf1c7]/85 text-[#504945]" : "bg-black/35 text-white/80";
  return (
    <div
      data-testid="video-clock"
      data-theme={theme}
      aria-hidden="true"
      className={`pointer-events-none absolute right-2 top-2 z-[25] rounded-md px-2 py-0.5 font-mono text-sm tabular-nums backdrop-blur-sm sm:right-3 sm:top-3 sm:text-base ${colors} ${
        dim ? "opacity-45" : ""
      }`}
    >
      {formatClock(nowMs, timezone)}
    </div>
  );
}

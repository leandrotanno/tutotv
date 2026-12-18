import { formatClock } from "../lib/format";

interface Props {
  nowMs: number;
  timezone: string;
  /** Na Tela de Dormir o relógio fica suave, como relógio de cabeceira. */
  dim?: boolean;
}

/** Relógio discreto HH:MM (24 h) no canto superior direito do container do vídeo. */
export function VideoClock({ nowMs, timezone, dim = false }: Props) {
  return (
    <div
      data-testid="video-clock"
      aria-hidden="true"
      className={`pointer-events-none absolute right-2 top-2 z-[25] rounded-md bg-black/35 px-2 py-0.5 font-mono text-sm tabular-nums text-white/80 backdrop-blur-sm sm:right-3 sm:top-3 sm:text-base ${
        dim ? "opacity-45" : ""
      }`}
    >
      {formatClock(nowMs, timezone)}
    </div>
  );
}

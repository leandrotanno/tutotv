import { useEffect, useState } from "react";
import { formatClock } from "../../lib/format";
import type { Mode, NowPlayingStatus, PublicState } from "../../lib/types";

const MODES: Array<{ id: Mode; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "day", label: "Dia" },
  { id: "night", label: "Noite" },
  { id: "live", label: "Live" },
  { id: "sleep", label: "Dormir" },
];
const MODE_NAME: Record<string, string> = { day: "Dia", night: "Noite", live: "Live", sleep: "Dormir" };

interface Props {
  state: PublicState;
  now: NowPlayingStatus | null;
  online: boolean;
  clockOffsetMs: number;
  busy: boolean;
  onMode: (m: Mode) => void;
  onMute: () => void;
  onSkip: () => void;
  onSleepAfter: () => void;
  onToggleExpanded: () => void;
}

const btn =
  "min-h-12 min-w-0 flex-1 basis-[7rem] break-words rounded-xl px-3 py-1 font-bold border-2 border-ctp-surface1 bg-ctp-surface0 text-ctp-text hover:bg-ctp-surface1 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ctp-mauve";
const btnOn = "!border-ctp-mauve !bg-ctp-mauve !text-ctp-crust";

export function RemoteControl({ state, now, online, clockOffsetMs, busy, onMode, onMute, onSkip, onSleepAfter, onToggleExpanded }: Props) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const showNow = online && now;
  let progress = 0;
  if (showNow && !now.isLive && now.durationSeconds > 0) {
    const elapsed = now.offsetSeconds + Math.max(0, (Date.now() + clockOffsetMs - now.updatedAtMs) / 1000);
    progress = Math.min(1, Math.max(0, elapsed / now.durationSeconds));
  }
  const liveDown = state.liveFallback || (state.mode === "live" && showNow && !now.isLive);

  return (
    <section aria-labelledby="remote-title" className="min-w-0 overflow-hidden rounded-2xl bg-ctp-mantle p-3 sm:p-5">
      <h2 id="remote-title" className="mb-3 text-lg font-bold text-ctp-mauve">
        Controle remoto
      </h2>
      <div className="flex min-w-0 gap-3" data-testid="now-playing">
        {showNow ? (
          <>
            <img src={now.thumbnailUrl} alt={`Miniatura de ${now.title}`} className="h-14 w-24 shrink-0 rounded-lg bg-ctp-surface0 object-cover sm:h-20 sm:w-36" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs uppercase tracking-wider text-ctp-subtext0">
                Modo: {MODE_NAME[state.effectiveMode] ?? state.effectiveMode}
              </p>
              <p className="line-clamp-2 break-words font-bold text-ctp-text">{now.title}</p>
              <p className="truncate text-sm text-ctp-subtext0">{now.channelTitle}</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {now.isLive && <span className="rounded bg-ctp-red px-2 py-0.5 text-xs font-black text-ctp-crust">AO VIVO</span>}
                {liveDown && <span className="rounded bg-ctp-peach px-2 py-0.5 text-xs font-black text-ctp-crust">live caiu</span>}
              </div>
              {!now.isLive && (
                <div
                  role="progressbar"
                  aria-label="Progresso do vídeo"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(progress * 100)}
                  className="mt-2 h-2 overflow-hidden rounded-full bg-ctp-surface0"
                >
                  <div className="h-full bg-ctp-green" style={{ width: `${progress * 100}%` }} />
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="min-w-0">
            <p className="break-words font-semibold text-ctp-text">
              {!online ? "Tablet desligado ou sem conexão" : state.effectiveMode === "sleep" ? "TV dormindo" : "Nada passando agora"}
            </p>
            <p className="text-sm text-ctp-subtext0">Modo: {MODE_NAME[state.effectiveMode] ?? state.effectiveMode}</p>
            {liveDown && <span className="mt-1 inline-block rounded bg-ctp-peach px-2 py-0.5 text-xs font-black text-ctp-crust">live caiu</span>}
          </div>
        )}
      </div>

      <div role="group" aria-label="Modo da TV" className="mt-4 flex flex-wrap gap-2">
        {MODES.map((m) => (
          <button key={m.id} type="button" aria-pressed={state.mode === m.id} disabled={busy} onClick={() => onMode(m.id)} className={`${btn} ${state.mode === m.id ? btnOn : ""}`}>
            {m.label}
          </button>
        ))}
      </div>
      {state.mode !== "auto" && state.modeUntil !== null && (
        <p className="mt-2 break-words text-sm text-ctp-yellow">
          Manual até {formatClock(state.modeUntil, state.timezone)}, depois volta ao Auto
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={state.muted} disabled={busy} onClick={onMute} className={`${btn} ${state.muted ? btnOn : ""}`}>
          {state.muted ? "Mudo (ligado)" : "Mudo"}
        </button>
        <button type="button" disabled={busy} onClick={onSkip} className={btn}>
          Pular
        </button>
        <button type="button" aria-pressed={state.sleepAfterCurrent} disabled={busy} onClick={onSleepAfter} className={`${btn} ${state.sleepAfterCurrent ? btnOn : ""}`}>
          {state.sleepAfterCurrent ? "Desligar ao fim (ativo)" : "Desligar ao fim"}
        </button>
        <button
          type="button"
          aria-label="Modo TV / Tela Cheia"
          aria-pressed={state.videoExpanded}
          disabled={busy}
          onClick={onToggleExpanded}
          className={`${btn} ${state.videoExpanded ? btnOn : ""}`}
        >
          <span className="block">Modo TV / Tela Cheia</span>
          <span className="block text-xs font-semibold">{state.videoExpanded ? "Tela Cheia (ativo)" : "Modo TV (Quarto)"}</span>
        </button>
      </div>
    </section>
  );
}

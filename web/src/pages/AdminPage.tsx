import { useCallback, useEffect, useRef, useState } from "react";
import { GridTab } from "../components/admin/GridTab";
import { RemoteControl } from "../components/admin/RemoteControl";
import { SettingsTab } from "../components/admin/SettingsTab";
import { PinPad } from "../components/PinPad";
import { useRealtime } from "../lib/useRealtime";
import { toHref } from "../lib/routes";
import type { Grid, ImportSummary, Mode, StateBundle, Video } from "../lib/types";
import * as api from "../services/api";
import { ApiError, clearToken, getToken, setToken } from "../services/api";

type TabId = "day" | "night" | "live" | "settings";
const TABS: Array<{ id: TabId; label: string }> = [
  { id: "day", label: "Dia" },
  { id: "night", label: "Noite" },
  { id: "live", label: "Lives 24h" },
  { id: "settings", label: "Horários" },
];

interface Props {
  onOpenTv: () => void;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = async (next: string) => {
    setPin(next);
    if (next.length !== 4) return;
    setBusy(true);
    setError("");
    try {
      const { token } = await api.login(next);
      setToken(token);
      onLogin();
    } catch (e) {
      setPin("");
      setError(e instanceof ApiError && e.status === 401 ? "PIN incorreto. Tente de novo." : e instanceof Error ? e.message : "Erro ao entrar.");
      setBusy(false);
    }
  };
  return (
    <main className="flex min-h-screen items-center justify-center bg-ctp-base p-4 text-ctp-text">
      <div className="flex w-full min-w-0 max-w-sm flex-col items-center gap-4 rounded-2xl bg-ctp-mantle p-4 sm:p-6">
        <h1 className="max-w-full break-words text-center text-2xl font-black text-ctp-mauve">Painel dos pais</h1>
        <p className="max-w-full break-words text-center text-ctp-subtext0">Digite o PIN de 4 dígitos</p>
        <PinPad value={pin} onChange={(v) => void change(v)} disabled={busy} />
        <p role="alert" className="min-h-6 max-w-full break-words text-center font-semibold text-ctp-red">
          {error}
        </p>
      </div>
    </main>
  );
}

function Panel({ onLogout, onOpenTv }: { onLogout: () => void; onOpenTv: () => void }) {
  const token = getToken();
  const rt = useRealtime({ role: "admin", token, onUnauthorized: onLogout });
  const [tab, setTab] = useState<TabId>("day");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const notify = useCallback((text: string, error = false) => {
    setToast({ text, error });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const { apply } = rt;
  const run = useCallback(
    async <T extends object>(fn: () => Promise<T>, ok?: string, onConflict?: string, keepSessionOn401 = false): Promise<T | null> => {
      setBusy(true);
      try {
        const r = await fn();
        if (!alive.current) return r;
        const b = r as Partial<StateBundle>;
        if (b.state && b.videos) apply({ state: b.state, videos: b.videos }, b.serverTimeMs);
        if (ok) notify(ok);
        return r;
      } catch (e) {
        if (!alive.current) return null;
        if (e instanceof ApiError && e.status === 401 && !keepSessionOn401) {
          clearToken();
          onLogout();
          return null;
        }
        notify(e instanceof ApiError && e.status === 409 && onConflict ? onConflict : e instanceof Error ? e.message : "Algo deu errado.", true);
        return null;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [apply, notify, onLogout],
  );

  const header = (
    <header className="flex flex-wrap items-center gap-2 bg-ctp-mantle px-3 py-3 sm:gap-3 sm:px-4">
      <h1 className="min-w-0 text-xl font-black text-ctp-mauve">TutoTV</h1>
      <span
        role="status"
        className={`flex min-w-0 items-center gap-2 rounded-full bg-ctp-surface0 px-3 py-1 text-sm font-semibold ${rt.online ? "text-ctp-green" : "text-ctp-overlay0"}`}
      >
        <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${rt.online ? "bg-ctp-green" : "bg-ctp-overlay0"}`} />
        {rt.online ? "Tablet online" : "Tablet offline"}
      </span>
      <nav aria-label="Atalhos" className="ml-auto flex flex-wrap items-center gap-2">
        <a
          href={toHref("/")}
          onClick={(e) => {
            e.preventDefault();
            onOpenTv();
          }}
          className="flex min-h-11 items-center rounded-lg border-2 border-ctp-surface1 px-3 font-bold text-ctp-blue focus-visible:outline-2 focus-visible:outline-ctp-mauve"
        >
          Abrir TV
        </a>
        <button
          type="button"
          onClick={() => {
            clearToken();
            onLogout();
          }}
          className="min-h-11 rounded-lg border-2 border-ctp-surface1 px-3 font-bold text-ctp-text focus-visible:outline-2 focus-visible:outline-ctp-mauve"
        >
          Sair
        </button>
      </nav>
    </header>
  );

  let body: React.ReactNode;
  if (rt.status === "loading") {
    body = (
      <p role="status" className="p-6 text-center text-ctp-subtext0">
        Carregando o painel…
      </p>
    );
  } else if (rt.status === "error" || !rt.state) {
    body = (
      <div className="min-w-0 p-6 text-center">
        <p role="alert" className="mb-3 break-words font-semibold text-ctp-red">
          {rt.error || "Não foi possível carregar o painel."}
        </p>
        <button type="button" onClick={rt.retry} className="min-h-12 rounded-xl bg-ctp-mauve px-5 font-bold text-ctp-crust">
          Tentar novamente
        </button>
      </div>
    );
  } else {
    const state = rt.state;
    const mutate = (fn: () => Promise<StateBundle>, ok?: string, conflict?: string) => void run(fn, ok, conflict);
    body = (
      <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-3 sm:p-5 lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
        <RemoteControl
          state={state}
          now={rt.now}
          online={rt.online}
          clockOffsetMs={rt.clockOffsetMs}
          busy={busy}
          onMode={(m: Mode) => mutate(() => api.control({ mode: m }), m === "auto" ? "Voltou ao Auto." : "Modo alterado.")}
          onMute={() => mutate(() => api.control({ muted: !state.muted }), state.muted ? "Som ligado." : "TV no mudo.")}
          onSkip={() => mutate(() => api.skip(), "Vídeo pulado.", "Não dá para pular agora (ao vivo, dormindo ou grade vazia).")}
          onToggleExpanded={() =>
            mutate(() => api.control({ videoExpanded: !state.videoExpanded }), state.videoExpanded ? "Voltou ao Modo TV." : "TV em Tela Cheia.")
          }
          onSleepAfter={() =>
            mutate(() => api.control({ sleepAfterCurrent: !state.sleepAfterCurrent }), state.sleepAfterCurrent ? "Desligar ao fim cancelado." : "A TV vai dormir ao fim do vídeo.")
          }
        />
        <section aria-label="Grades e ajustes" className="min-w-0 overflow-hidden rounded-2xl bg-ctp-mantle p-3 sm:p-4">
          <div role="tablist" aria-label="Seções" className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-ctp-crust p-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls="tab-panel"
                onClick={() => setTab(t.id)}
                className={`min-h-11 min-w-0 truncate rounded-lg px-1 text-xs font-bold sm:text-sm ${tab === t.id ? "bg-ctp-mauve text-ctp-crust" : "text-ctp-subtext0 hover:bg-ctp-surface0"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === "settings" ? (
              <SettingsTab
                state={state}
                busy={busy}
                onSave={async (patch, msg) => (await run(() => api.saveSettings(patch), msg)) !== null}
                onChangePin={async (c, n) => (await run(() => api.changePin(c, n), "PIN alterado.", undefined, true)) !== null}
              />
            ) : (
              <GridTab
                key={tab}
                grid={tab as Grid}
                videos={rt.videos}
                busy={busy}
                onImport={async (text, grid): Promise<ImportSummary | null> => {
                  const r = await run(() => api.importVideos(text, grid), "Importação concluída.");
                  return r;
                }}
                onReorder={(grid, ids) => mutate(() => api.reorderVideos(grid, ids), "Ordem atualizada.")}
                onToggle={(v: Video) => mutate(() => api.patchVideo(v.id, !v.enabled), v.enabled ? "Vídeo desativado." : "Vídeo ativado.")}
                onRemove={(v: Video) => mutate(() => api.deleteVideo(v.id), "Vídeo removido.")}
              />
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ctp-base text-ctp-text">
      {header}
      {body}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
        {toast && (
          <p role={toast.error ? "alert" : "status"} className={`max-w-full break-words rounded-xl px-4 py-2 text-center font-semibold shadow-lg ${toast.error ? "bg-ctp-red text-ctp-crust" : "bg-ctp-green text-ctp-crust"}`}>
            {toast.text}
          </p>
        )}
      </div>
    </div>
  );
}

export function AdminPage({ onOpenTv }: Props) {
  const [authed, setAuthed] = useState(() => getToken() !== null);
  if (!authed) return <Login onLogin={() => setAuthed(true)} />;
  return <Panel onLogout={() => setAuthed(false)} onOpenTv={onOpenTv} />;
}

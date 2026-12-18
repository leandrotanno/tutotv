import { useMemo, useState } from "react";
import { formatDuration } from "../../lib/format";
import { isPlayableRecorded } from "../../lib/linear";
import type { Grid, ImportSummary, Video } from "../../lib/types";

interface Props {
  grid: Grid;
  videos: Video[];
  busy: boolean;
  onImport: (text: string, grid: Grid) => Promise<ImportSummary | null>;
  onReorder: (grid: Grid, ids: number[]) => void;
  onToggle: (video: Video) => void;
  onRemove: (video: Video) => void;
}

const small =
  "min-h-11 max-w-full break-words rounded-lg border-2 border-ctp-surface1 bg-ctp-surface0 px-3 text-sm font-bold text-ctp-text hover:bg-ctp-surface1 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-ctp-mauve";

function Summary({ s }: { s: ImportSummary }) {
  return (
    <section aria-label="Resumo da importação" className="min-w-0 overflow-hidden rounded-xl bg-ctp-surface0 p-3 text-sm text-ctp-text">
      <ul className="grid grid-cols-1 gap-x-4 gap-y-1 min-[360px]:grid-cols-2">
        <li>Adicionados: {s.added}</li>
        <li>Bloqueados: {s.blocked}</li>
        <li>Duplicados: {s.duplicates}</li>
        <li>Movidos para Lives: {s.movedToLive}</li>
        <li>Mixes ignorados: {s.ignoredMixes}</li>
        <li>Não encontrados: {s.notFound.length}</li>
      </ul>
      {s.notFound.length > 0 && <p className="mt-2 break-all text-ctp-yellow [overflow-wrap:anywhere]">Não encontrados: {s.notFound.join(", ")}</p>}
      {s.errors.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-ctp-red">
          {s.errors.map((e, i) => (
            <li key={i} className="break-words">{e}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function GridTab({ grid, videos, busy, onImport, onReorder, onToggle, onRemove }: Props) {
  const [text, setText] = useState("");
  const [importing, setImporting] = useState(false);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (id: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const list = useMemo(
    () => videos.filter((v) => v.grid === grid).sort((a, b) => a.position - b.position || a.id - b.id),
    [videos, grid],
  );
  // Avulsos ficam soltos; vídeos da mesma playlist viram um bloco recolhível na posição do primeiro.
  const entries = useMemo(() => {
    type Group = { type: "playlist"; id: string; title: string; videos: Video[] };
    const out: Array<{ type: "video"; video: Video } | Group> = [];
    const groups = new Map<string, Group>();
    for (const v of list) {
      if (v.playlistId == null) {
        out.push({ type: "video", video: v });
        continue;
      }
      let g = groups.get(v.playlistId);
      if (!g) {
        g = { type: "playlist", id: v.playlistId, title: v.playlistTitle || "Playlist", videos: [] };
        groups.set(v.playlistId, g);
        out.push(g);
      }
      g.videos.push(v);
    }
    return out;
  }, [list]);
  const playable = list.filter((v) => (grid === "live" ? v.enabled && v.embeddable : isPlayableRecorded(v)));
  const loopSeconds = playable.reduce((s, v) => s + v.durationSeconds, 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || importing) return;
    setImporting(true);
    const r = await onImport(text, grid);
    setImporting(false);
    if (r) {
      setSummary(r);
      setText("");
    }
  };

  const move = (index: number, delta: -1 | 1) => {
    const ids = list.map((v) => v.id);
    const t = index + delta;
    if (t < 0 || t >= ids.length) return;
    [ids[index], ids[t]] = [ids[t], ids[index]];
    onReorder(grid, ids);
  };

  const renderItem = (v: Video) => {
    const i = list.indexOf(v);
    return (
      <li key={v.id} data-testid={`video-${v.id}`} className="min-w-0 overflow-hidden rounded-xl bg-ctp-mantle p-3">
        <div className="flex min-w-0 gap-3">
          <img src={v.thumbnailUrl} alt="" className="h-14 w-24 shrink-0 rounded-lg bg-ctp-surface0 object-cover" />
          <div className="min-w-0 flex-1">
            <p className={`line-clamp-2 break-words font-bold ${v.enabled ? "text-ctp-text" : "text-ctp-overlay0"}`}>{v.title}</p>
            <p className="truncate text-sm text-ctp-subtext0">
              {v.channelTitle} · {v.isLive ? "AO VIVO" : formatDuration(v.durationSeconds)}
            </p>
            {!v.embeddable && <span className="mt-1 inline-block rounded bg-ctp-red px-2 py-0.5 text-xs font-black text-ctp-crust">Bloqueado</span>}
          </div>
        </div>
        {confirmId === v.id ? (
          <div role="alertdialog" aria-label={`Confirmar remoção de ${v.title}`} className="mt-3 flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words text-sm text-ctp-yellow">Remover este vídeo da grade?</span>
            <button type="button" disabled={busy} className={`${small} !bg-ctp-red !text-ctp-crust`} onClick={() => { setConfirmId(null); onRemove(v); }}>
              Sim, remover
            </button>
            <button type="button" className={small} onClick={() => setConfirmId(null)}>
              Cancelar
            </button>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy || i === 0} className={small} onClick={() => move(i, -1)}>
              Subir
            </button>
            <button type="button" disabled={busy || i === list.length - 1} className={small} onClick={() => move(i, 1)}>
              Descer
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={v.enabled}
              aria-label={v.enabled ? "Desativar" : "Ativar"}
              disabled={busy || !v.embeddable}
              className={`${small} ${v.enabled ? "!border-ctp-green !text-ctp-green" : ""}`}
              onClick={() => onToggle(v)}
            >
              {v.enabled ? "Ativo" : "Inativo"}
            </button>
            <button type="button" disabled={busy} className={`${small} ml-auto text-ctp-red`} onClick={() => setConfirmId(v.id)}>
              Remover
            </button>
          </div>
        )}
      </li>
    );
  };

  const fieldId = `import-${grid}`;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <form onSubmit={submit} className="flex min-w-0 flex-col gap-2">
        <label htmlFor={fieldId} className="break-words text-sm font-semibold text-ctp-subtext0">
          {grid === "live" ? "Cole links de lives" : "Cole links de vídeos ou playlists (um ou vários)"}
        </label>
        <textarea
          id={fieldId}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full min-w-0 rounded-xl border-2 border-ctp-surface1 bg-ctp-crust p-3 text-ctp-text focus-visible:outline-2 focus-visible:outline-ctp-mauve"
        />
        <button type="submit" disabled={importing || !text.trim()} className="min-h-12 rounded-xl bg-ctp-mauve px-4 font-bold text-ctp-crust disabled:opacity-50">
          {importing ? "Importando…" : "Importar"}
        </button>
      </form>

      {summary && <Summary s={summary} />}

      <p className="break-words text-sm text-ctp-subtext0" data-testid="loop-info">
        {grid === "live"
          ? `${playable.length} ${playable.length === 1 ? "live ativa" : "lives ativas"}`
          : `${playable.length} ${playable.length === 1 ? "vídeo" : "vídeos"} no loop · ${formatDuration(loopSeconds)}`}
      </p>

      {list.length === 0 ? (
        <p className="break-words rounded-xl bg-ctp-mantle p-4 text-center text-ctp-subtext0">Nenhum vídeo aqui ainda. Cole um link acima.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((e) =>
            e.type === "video" ? (
              renderItem(e.video)
            ) : (
              <li key={`pl-${e.id}`} data-testid={`playlist-${e.id}`} className="min-w-0 overflow-hidden rounded-xl bg-ctp-mantle">
                <button
                  type="button"
                  aria-expanded={openGroups.has(e.id)}
                  aria-controls={`playlist-items-${e.id}`}
                  onClick={() => toggleGroup(e.id)}
                  className="flex min-h-14 w-full min-w-0 items-center gap-3 p-3 text-left text-ctp-text focus-visible:outline-2 focus-visible:outline-ctp-mauve"
                >
                  <span aria-hidden="true" className={`shrink-0 text-ctp-mauve transition-transform ${openGroups.has(e.id) ? "rotate-90" : ""}`}>
                    ▶
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 break-words font-bold">{e.title}</span>
                    <span className="block truncate text-sm text-ctp-subtext0">
                      {e.videos.length} {e.videos.length === 1 ? "vídeo" : "vídeos"} · {formatDuration(e.videos.reduce((sum, v) => sum + v.durationSeconds, 0))}
                    </span>
                  </span>
                </button>
                {openGroups.has(e.id) && (
                  <ul id={`playlist-items-${e.id}`} className="flex flex-col gap-3 px-2 pb-3">
                    {e.videos.map(renderItem)}
                  </ul>
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

import { useState, type FormEvent } from "react";
import { useSchedule } from "../hooks/useSchedule";
import { formatDuration } from "../lib/format";

export function SchedulePage() {
  const s = useSchedule();
  const [url, setUrl] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (s.importing) return;
    if (await s.importUrl(url.trim())) setUrl("");
  };

  const { items, totalDurationSeconds } = s.data;
  const res = s.importResult;

  return (
    <>
      <h2 className="tv-heading">Gerenciar grade</h2>

      <section aria-labelledby="importar-titulo" className="tv-panel">
        <h3 id="importar-titulo" className="tv-heading">Importar</h3>
        <form onSubmit={submit} className="mt-3 flex flex-col gap-3" noValidate>
          <label htmlFor="import-url" className="text-lg font-bold">
            Link do vídeo ou playlist do YouTube
          </label>
          <input
            id="import-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-describedby="import-ajuda"
            className="tv-input"
          />
          <p id="import-ajuda" className="text-base">
            Cole o link de um vídeo único ou de uma playlist (/playlist?list=...). Playlists importam até 50 vídeos.
          </p>
          <button type="submit" disabled={s.importing} className="tv-button self-start">
            {s.importing ? "Importando…" : "Importar"}
          </button>
        </form>
        {s.importError && (
          <div role="alert" className="mt-3 text-lg">
            <p className="font-bold text-[var(--color-tv-pink)]">{s.importError}</p>
            {s.importErrorSkipped.length > 0 && (
              <ul className="list-disc pl-6">
                {s.importErrorSkipped.map((k, i) => (
                  <li key={`${k.youtubeId}-${i}`}>{k.title}: {k.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {res && (
          <div role="status" className="mt-3 text-lg">
            <p className="font-bold text-[var(--color-tv-green)]">
              {res.imported.length === 1
                ? "1 vídeo importado."
                : `${res.imported.length} vídeos importados.`}
            </p>
            {res.truncated && (
              <p>Atenção: a playlist tem mais vídeos; só os primeiros {res.limit} foram importados.</p>
            )}
            {res.skipped.length > 0 && (
              <div>
                <p>{res.skipped.length === 1 ? "1 vídeo ignorado:" : `${res.skipped.length} vídeos ignorados:`}</p>
                <ul className="list-disc pl-6">
                  {res.skipped.map((k, i) => (
                    <li key={`${k.youtubeId}-${i}`}>{k.title}: {k.message}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="lista-titulo" className="tv-panel">
        <h3 id="lista-titulo" className="tv-heading">Programação</h3>

        {s.state === "loading" && (
          <div role="status" aria-live="polite" className="mt-3 flex items-center gap-3">
            <span className="tv-static" aria-hidden="true" />
            <p className="text-lg">Carregando a grade…</p>
          </div>
        )}

        {s.state === "error" && (
          <div role="alert" className="mt-3">
            <p className="text-lg">{s.loadError}</p>
            <button type="button" onClick={s.reload} className="tv-button mt-3">Tentar novamente</button>
          </div>
        )}

        {s.state === "success" && items.length === 0 && (
          <p className="mt-3 text-lg">
            A grade está vazia. Importe o primeiro vídeo ou playlist do YouTube acima.
          </p>
        )}

        {s.state === "success" && items.length > 0 && (
          <>
            <p className="mt-3 text-lg">
              {items.length === 1 ? "1 vídeo" : `${items.length} vídeos`} · duração total{" "}
              <strong>{formatDuration(totalDurationSeconds)}</strong>
            </p>
            {s.actionError && (
              <p role="alert" className="mt-3 text-lg font-bold text-[var(--color-tv-pink)]">{s.actionError}</p>
            )}
            <ol className="mt-4 flex flex-col gap-4">
              {items.map((item, index) => (
                <li key={item.id} className="flex flex-col gap-3 rounded-lg border-2 border-[var(--color-tv-cyan)] p-3 sm:flex-row sm:items-center">
                  <div className="flex flex-col gap-3 min-[480px]:flex-row min-[480px]:items-start sm:flex-1">
                    <div className="flex items-center gap-3 min-[480px]:contents">
                    <span className="font-[var(--font-mono-tv)] text-xl font-bold text-[var(--color-tv-yellow)]">
                      #{index + 1}
                    </span>
                    <img
                      src={item.thumbnailUrl}
                      alt={`Miniatura do vídeo ${item.title}`}
                      loading="lazy"
                      className="aspect-video w-28 flex-none rounded border-2 border-[var(--color-tv-yellow)] object-cover"
                    />
                    </div>
                    <div className="min-w-0">
                      <p id={`item-titulo-${item.id}`} className="break-words text-lg font-bold">{item.title}</p>
                      <p className="font-[var(--font-mono-tv)]">{formatDuration(item.durationSeconds)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="tv-button"
                      disabled={s.busy || index === 0}
                      onClick={() => s.move(index, -1)}
                      aria-describedby={`item-titulo-${item.id}`}
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      className="tv-button"
                      disabled={s.busy || index === items.length - 1}
                      onClick={() => s.move(index, 1)}
                      aria-describedby={`item-titulo-${item.id}`}
                    >
                      Descer
                    </button>
                    <button
                      type="button"
                      className="tv-button tv-button-danger"
                      disabled={s.busy}
                      onClick={() => s.remove(item.id, item.title)}
                      aria-describedby={`item-titulo-${item.id}`}
                    >
                      {s.removingId === item.id ? "Removendo…" : "Remover"}
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}

        {s.state === "success" && items.length === 0 && s.actionError && (
          <p role="alert" className="mt-3 text-lg font-bold text-[var(--color-tv-pink)]">{s.actionError}</p>
        )}
        {s.notice && (
          <p role="status" className="mt-3 text-lg font-bold text-[var(--color-tv-green)]">{s.notice}</p>
        )}
      </section>
    </>
  );
}

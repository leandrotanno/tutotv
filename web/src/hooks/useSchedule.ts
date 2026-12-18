import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  getSchedule,
  importSchedule,
  removeScheduleItem,
  reorderSchedule,
  type ImportResponse,
  type ScheduleResponse,
  type SkippedItem,
} from "../services/schedule";

export type LoadState = "loading" | "success" | "error";

const msg = (e: unknown) => (e instanceof Error ? e.message : "Ocorreu um erro inesperado.");

export function useSchedule() {
  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<ScheduleResponse>({ items: [], totalDurationSeconds: 0 });
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importErrorSkipped, setImportErrorSkipped] = useState<SkippedItem[]>([]);
  const [importResult, setImportResult] = useState<ImportResponse | null>(null);
  const alive = useRef(true);

  const load = useCallback(() => {
    setState("loading");
    getSchedule().then(
      (r) => {
        if (!alive.current) return;
        setData(r);
        setState("success");
      },
      (e) => {
        if (!alive.current) return;
        setLoadError(msg(e));
        setState("error");
      },
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const importUrl = useCallback(async (url: string): Promise<boolean> => {
    setImportError("");
    setImportErrorSkipped([]);
    if (!url.trim()) {
      setImportError("Informe um link válido do YouTube.");
      return false;
    }
    setImporting(true);
    setImportResult(null);
    setNotice("");
    try {
      const result = await importSchedule(url);
      if (!alive.current) return true;
      setImportResult(result);
      try {
        const fresh = await getSchedule();
        if (alive.current) {
          setData(fresh);
          setLoadError("");
          setState("success");
        }
      } catch {
        if (alive.current) setImportError("Importado, mas não foi possível atualizar a lista. Recarregue a página.");
      }
      return true;
    } catch (e) {
      if (alive.current) {
        setImportError(msg(e));
        if (e instanceof ApiError) setImportErrorSkipped(e.skipped);
      }
      return false;
    } finally {
      if (alive.current) setImporting(false);
    }
  }, []);

  const move = useCallback(
    async (index: number, delta: -1 | 1) => {
      const ids = data.items.map((i) => i.id);
      const target = index + delta;
      if (target < 0 || target >= ids.length) return;
      [ids[index], ids[target]] = [ids[target], ids[index]];
      setBusy(true);
      setActionError("");
      setNotice("");
      try {
        const r = await reorderSchedule(ids);
        if (alive.current) setData(r);
      } catch (e) {
        if (alive.current) setActionError(msg(e));
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [data.items],
  );

  const remove = useCallback(
    async (id: number, title: string) => {
      setBusy(true);
      setRemovingId(id);
      setActionError("");
      setNotice("");
      try {
        const r = await removeScheduleItem(id);
        if (alive.current) {
          setData(r);
          setNotice(`"${title}" foi removido da grade.`);
        }
      } catch (e) {
        if (alive.current) setActionError(msg(e));
      } finally {
        if (alive.current) {
          setBusy(false);
          setRemovingId(null);
        }
      }
    },
    [],
  );

  return {
    state, data, loadError, reload: load, busy, removingId, actionError, notice,
    importing, importError, importErrorSkipped, importResult, importUrl, move, remove,
  };
}

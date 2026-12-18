import { useEffect, useRef, useState } from "react";
import { PinPad } from "./PinPad";
import { ApiError, login, setToken } from "../services/api";

interface Props {
  onClose: () => void;
  onSuccess: () => void;
}

/** Modal de PIN da TV: sem dica de PIN; valida em POST /api/auth. */
export function PinModal({ onClose, onSuccess }: Props) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const submit = async (value: string) => {
    setBusy(true);
    setError("");
    try {
      const { token } = await login(value);
      setToken(token);
      if (alive.current) onSuccess();
    } catch (e) {
      if (!alive.current) return;
      setPin("");
      setError(e instanceof ApiError && e.status === 401 ? "PIN incorreto. Tente de novo." : e instanceof Error ? e.message : "Erro ao entrar.");
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const change = (next: string) => {
    setPin(next);
    if (next.length === 4) void submit(next);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-title"
        className="flex w-full min-w-0 max-w-sm flex-col items-center gap-4 rounded-2xl bg-[#1e1e2e] p-4 text-[#cdd6f4] sm:p-6"
      >
        <h2 id="pin-title" className="max-w-full break-words text-center text-xl font-bold">
          Digite o PIN
        </h2>
        <PinPad value={pin} onChange={change} disabled={busy} />
        <p role="alert" className="min-h-6 max-w-full break-words text-center font-semibold text-[#f38ba8]">
          {error}
        </p>
        <button type="button" onClick={onClose} className="min-h-12 rounded-lg px-4 font-semibold text-[#a6adc8] underline">
          Cancelar
        </button>
      </div>
    </div>
  );
}

import type { HealthState } from "../hooks/useHealth";

interface Props {
  state: HealthState;
  onRetry: () => void;
}

export function SignalStatus({ state, onRetry }: Props) {
  if (state === "loading") {
    return (
      <div role="status" aria-live="polite" className="tv-panel flex items-center gap-3">
        <span className="tv-static" aria-hidden="true" />
        <p className="text-lg">Sintonizando o sinal…</p>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div role="alert" className="tv-panel tv-panel-error">
        <p className="tv-heading">Sem sinal</p>
        <p className="mt-2 text-lg">
          Não foi possível falar com o servidor da TutoTV. Verifique sua conexão e tente de novo.
        </p>
        <button type="button" onClick={onRetry} className="tv-button mt-4">
          Tentar novamente
        </button>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="tv-panel flex items-center gap-3">
      <span className="tv-dot" aria-hidden="true" />
      <p className="text-lg font-bold">Sinal no ar</p>
    </div>
  );
}

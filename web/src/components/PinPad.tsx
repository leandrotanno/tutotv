import { useEffect } from "react";

interface Props {
  value: string;
  onChange: (next: string) => void;
  length?: number;
  disabled?: boolean;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** Teclado numérico de PIN (controlado). Aceita também o teclado físico. */
export function PinPad({ value, onChange, length = 4, disabled }: Props) {
  const add = (d: string) => {
    if (!disabled && value.length < length) onChange(value + d);
  };
  const back = () => {
    if (!disabled) onChange(value.slice(0, -1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) add(e.key);
      else if (e.key === "Backspace") back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const key = "pin-key flex min-h-14 min-w-14 items-center justify-center rounded-xl text-2xl font-bold disabled:opacity-50";
  return (
    <div className="flex flex-col items-center gap-4">
      <div role="img" aria-label={`${value.length} de ${length} dígitos informados`} className="flex gap-3">
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            data-testid="pin-dot"
            data-filled={i < value.length}
            className={`h-4 w-4 rounded-full border-2 border-current ${i < value.length ? "bg-current" : ""}`}
          />
        ))}
      </div>
      <div className="grid w-full max-w-[17rem] grid-cols-3 gap-3">
        {KEYS.map((k) => (
          <button key={k} type="button" disabled={disabled} className={key} onClick={() => add(k)}>
            {k}
          </button>
        ))}
        <span aria-hidden="true" />
        <button type="button" disabled={disabled} className={key} onClick={() => add("0")}>
          0
        </button>
        <button type="button" disabled={disabled} className={key} onClick={back} aria-label="Apagar">
          ⌫
        </button>
      </div>
    </div>
  );
}

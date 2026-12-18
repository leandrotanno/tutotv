import { useState } from "react";
import { formatDateTime } from "../../lib/format";
import type { PublicState } from "../../lib/types";
import type { SettingsPatch } from "../../services/api";

interface Props {
  state: PublicState;
  busy: boolean;
  onSave: (patch: SettingsPatch, message: string) => Promise<boolean>;
  onChangePin: (current: string, next: string) => Promise<boolean>;
}

const input =
  "min-h-12 w-full rounded-xl border-2 border-ctp-surface1 bg-ctp-crust px-3 text-ctp-text focus-visible:outline-2 focus-visible:outline-ctp-mauve";
const primary = "min-h-12 rounded-xl bg-ctp-mauve px-4 font-bold text-ctp-crust disabled:opacity-50";
const card = "flex flex-col gap-3 rounded-2xl bg-ctp-mantle p-4";

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-ctp-subtext0">
        {label}
      </label>
      {children}
    </div>
  );
}

function ScheduleForm({ state, busy, onSave }: Pick<Props, "state" | "busy" | "onSave">) {
  const [dayStart, setDayStart] = useState(state.dayStart);
  const [nightStart, setNightStart] = useState(state.nightStart);
  const [sleepStart, setSleepStart] = useState(state.sleepStart);
  const [childName, setChildName] = useState(state.childName);
  const valid = Boolean(dayStart && nightStart && sleepStart && childName.trim());
  return (
    <form
      className={card}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void onSave({ dayStart, nightStart, sleepStart, childName: childName.trim() }, "Horários salvos.");
      }}
    >
      <h3 className="font-bold text-ctp-mauve">Horários e nome</h3>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
        <Field id="dayStart" label="Início do Dia">
          <input id="dayStart" type="time" className={input} value={dayStart} onChange={(e) => setDayStart(e.target.value)} />
        </Field>
        <Field id="nightStart" label="Início da Noite">
          <input id="nightStart" type="time" className={input} value={nightStart} onChange={(e) => setNightStart(e.target.value)} />
        </Field>
        <Field id="sleepStart" label="Hora de dormir">
          <input id="sleepStart" type="time" className={input} value={sleepStart} onChange={(e) => setSleepStart(e.target.value)} />
        </Field>
      </div>
      <Field id="childName" label="Nome da criança">
        <input id="childName" type="text" maxLength={60} className={input} value={childName} onChange={(e) => setChildName(e.target.value)} />
      </Field>
      <button type="submit" disabled={busy || !valid} className={primary}>
        Salvar horários
      </button>
    </form>
  );
}

function Simulator({ state, busy, onSave }: Pick<Props, "state" | "busy" | "onSave">) {
  const [value, setValue] = useState("");
  const active = state.simulatedOffsetMs !== null;
  return (
    <section className={card} aria-labelledby="sim-title">
      <h3 id="sim-title" className="font-bold text-ctp-mauve">
        Simulador de relógio
      </h3>
      {active && (
        <p role="status" className="text-sm text-ctp-yellow">
          Simulador ativo: agora são {formatDateTime(Date.now() + (state.simulatedOffsetMs ?? 0), state.timezone)}
        </p>
      )}
      <Field id="simTime" label="Data e hora simuladas">
        <input id="simTime" type="datetime-local" className={input} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !value}
          className={primary}
          onClick={() => {
            const d = new Date(value);
            if (!Number.isNaN(d.getTime())) void onSave({ simulatedTimeIso: d.toISOString() }, "Simulador ativado.");
          }}
        >
          Ativar simulador
        </button>
        <button
          type="button"
          disabled={busy || !active}
          className="min-h-12 rounded-xl border-2 border-ctp-surface1 bg-ctp-surface0 px-4 font-bold text-ctp-text disabled:opacity-50"
          onClick={() => void onSave({ simulatedTimeIso: null }, "Voltou ao horário real.")}
        >
          Voltar ao horário real
        </button>
      </div>
    </section>
  );
}

function PinForm({ busy, onChangePin }: Pick<Props, "busy" | "onChangePin">) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(current) || !/^\d{4}$/.test(next)) {
      setError("O PIN tem 4 dígitos.");
      return;
    }
    setError("");
    if (await onChangePin(current, next)) {
      setCurrent("");
      setNext("");
    }
  };
  const digits = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/\D/g, "").slice(0, 4));
  return (
    <form className={card} onSubmit={submit}>
      <h3 className="font-bold text-ctp-mauve">Trocar PIN</h3>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <Field id="pinCurrent" label="PIN atual">
          <input id="pinCurrent" type="password" inputMode="numeric" autoComplete="off" maxLength={4} className={input} value={current} onChange={digits(setCurrent)} />
        </Field>
        <Field id="pinNext" label="Novo PIN">
          <input id="pinNext" type="password" inputMode="numeric" autoComplete="off" maxLength={4} className={input} value={next} onChange={digits(setNext)} />
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-sm text-ctp-red">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={primary}>
        Trocar PIN
      </button>
    </form>
  );
}

export function SettingsTab({ state, busy, onSave, onChangePin }: Props) {
  const formKey = `${state.dayStart}|${state.nightStart}|${state.sleepStart}|${state.childName}`;
  return (
    <div className="flex flex-col gap-4">
      <ScheduleForm key={formKey} state={state} busy={busy} onSave={onSave} />
      <Simulator state={state} busy={busy} onSave={onSave} />
      <PinForm busy={busy} onChangePin={onChangePin} />
    </div>
  );
}

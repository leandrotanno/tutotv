import type { ChannelChoice } from "../lib/linear";

export const CHANNEL_LABEL = { day: "Dia", night: "Noite", live: "Lives 24h" } as const;
export const CHANNEL_COLOR = { day: "#ffd23f", night: "#b4befe", live: "#ff3b6b" } as const;

interface Props {
  value: ChannelChoice;
  available: Array<"day" | "night" | "live">;
  onChange: (c: ChannelChoice) => void;
  variant: "standby" | "player";
  className?: string;
}

/** Seletor de canal curado: Auto + canais com vídeos tocáveis. */
export function ChannelPicker({ value, available, onChange, variant, className = "" }: Props) {
  const options: Array<{ id: ChannelChoice; label: string }> = [
    { id: "auto", label: "Auto" },
    ...available.map((c) => ({ id: c as ChannelChoice, label: CHANNEL_LABEL[c] })),
  ];
  const size = variant === "standby" ? "min-h-12 px-5 text-lg" : "min-h-11 px-3 text-sm opacity-60 hover:opacity-100 focus-within:opacity-100";
  return (
    <div role="group" aria-label="Canal" data-testid="channel-picker" className={`flex flex-wrap justify-center gap-2 ${className}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`${size} rounded-full border-2 border-current font-bold backdrop-blur ${
            value === o.id ? "bg-white/90 text-black" : "bg-black/40 text-white"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

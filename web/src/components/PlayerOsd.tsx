interface Props {
  title: string;
  channel: "day" | "night" | "live";
  theme?: "day" | "night";
}

export const CHANNEL_COLOR = { day: "#ffd23f", night: "#b4befe", live: "#ff3b6b" } as const;
/** Gruvbox Light: destaques por canal no tema Dia. */
const CHANNEL_COLOR_DAY = { day: "#b57614", night: "#458588", live: "#cc241d" } as const;
const LABEL = { day: "Dia", night: "Noite", live: "Ao vivo" } as const;

/** OSD translúcido no canto superior esquerdo; bolinha colorida por canal; Gruvbox Light no Dia. */
export function PlayerOsd({ title, channel, theme = "night" }: Props) {
  const light = theme === "day";
  const color = (light ? CHANNEL_COLOR_DAY : CHANNEL_COLOR)[channel];
  return (
    <div
      data-testid="player-osd"
      data-channel={channel}
      data-theme={theme}
      className={`pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100%-5.5rem)] items-center gap-2 overflow-hidden rounded-lg px-2 py-1 text-xs font-bold sm:px-3 sm:py-2 sm:text-base ${
        light ? "border border-[#d5c4a1] bg-[#fbf1c7]/90 text-[#3c3836]" : "bg-black/55 text-[var(--color-tv-cream)]"
      }`}
    >
      <span data-testid="osd-dot" aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 10px ${color}` }} />
      <span className="shrink-0 uppercase tracking-wider" style={{ color }}>{LABEL[channel]}</span>
      <span className="min-w-0 truncate">{title}</span>
    </div>
  );
}

import { CHANNEL_COLOR } from "./ChannelPicker";

interface Props {
  title: string;
  channel: "day" | "night" | "live";
}

const LABEL = { day: "Dia", night: "Noite", live: "Ao vivo" } as const;

/** OSD translúcido no canto superior esquerdo; bolinha colorida por canal. */
export function PlayerOsd({ title, channel }: Props) {
  const color = CHANNEL_COLOR[channel];
  return (
    <div
      data-testid="player-osd"
      data-channel={channel}
      className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[80vw] items-center gap-2 rounded-lg bg-black/55 px-3 py-2 text-sm font-bold text-[var(--color-tv-cream)] sm:text-base"
    >
      <span data-testid="osd-dot" aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 10px ${color}` }} />
      <span className="uppercase tracking-wider" style={{ color }}>{LABEL[channel]}</span>
      <span className="truncate">{title}</span>
    </div>
  );
}

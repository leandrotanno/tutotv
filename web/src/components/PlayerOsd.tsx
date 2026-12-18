interface Props {
  title: string;
}

/** OSD translúcido no canto superior esquerdo; o pai controla quando aparece. */
export function PlayerOsd({ title }: Props) {
  return (
    <div
      data-testid="player-osd"
      className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[80vw] items-center gap-2 rounded-lg bg-black/55 px-3 py-2 text-sm font-bold text-[var(--color-tv-cream)] sm:text-base"
    >
      <span aria-hidden="true" className="tv-dot shrink-0" />
      <span className="uppercase tracking-wider text-[var(--color-tv-yellow)]">Ao vivo</span>
      <span className="truncate">{title}</span>
    </div>
  );
}

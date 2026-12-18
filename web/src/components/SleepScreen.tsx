interface Props {
  childName: string;
}

const STARS = [
  [8, 12, 0], [20, 30, 1.2], [35, 8, 0.6], [50, 22, 1.8], [64, 10, 0.3], [78, 28, 1.5],
  [90, 14, 0.9], [14, 55, 2.1], [86, 52, 0.4], [30, 70, 1.1], [70, 72, 1.9], [48, 85, 0.7],
] as const;

/**
 * Tela de Dormir: tema escuro e quente, lua que "respira", estrelas piscando. Sem controles.
 * Ocupa a tela da TV apagada (container pai posicionado), então os tamanhos acompanham a largura dela.
 */
export function SleepScreen({ childName }: Props) {
  return (
    <section
      data-testid="sleep-screen"
      className="@container absolute inset-0 z-[14] flex min-w-0 flex-col items-center justify-center gap-1 overflow-hidden bg-gradient-to-b from-[#1b1224] via-[#2a1a2e] to-[#3a2230] p-2 text-center sm:gap-3 sm:p-4 text-[#ffe8c7]"
    >
      {STARS.map(([x, y, d], i) => (
        <span
          key={i}
          aria-hidden="true"
          className="sleep-star absolute h-1 w-1 rounded-full bg-[#ffe8c7] sm:h-1.5 sm:w-1.5"
          style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }}
        />
      ))}
      <div
        aria-hidden="true"
        className="sleep-moon h-[clamp(1rem,10cqw,8rem)] w-[clamp(1rem,10cqw,8rem)] shrink-0 rounded-full bg-[#ffd9a0] shadow-[0_0_20px_4px_rgba(255,217,160,0.35)] sm:shadow-[0_0_40px_10px_rgba(255,217,160,0.35)]"
      />
      <h1 className="max-w-full break-words text-[clamp(0.625rem,6cqw,3rem)] font-black leading-tight">A TutoTV foi dormir</h1>
      <p className="max-w-full break-words text-[clamp(0.5625rem,4cqw,1.75rem)] font-semibold leading-tight">Boa noite, {childName}</p>
    </section>
  );
}

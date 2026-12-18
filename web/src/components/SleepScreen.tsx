interface Props {
  childName: string;
}

const STARS = [
  [8, 12, 0], [20, 30, 1.2], [35, 8, 0.6], [50, 22, 1.8], [64, 10, 0.3], [78, 28, 1.5],
  [90, 14, 0.9], [14, 55, 2.1], [86, 52, 0.4], [30, 70, 1.1], [70, 72, 1.9], [48, 85, 0.7],
] as const;

/** Tela de Dormir: tema escuro e quente, lua que "respira", estrelas piscando. Sem controles. */
export function SleepScreen({ childName }: Props) {
  return (
    <main
      data-testid="sleep-screen"
      className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-6 overflow-hidden bg-gradient-to-b from-[#1b1224] via-[#2a1a2e] to-[#3a2230] px-6 text-center text-[#ffe8c7]"
    >
      {STARS.map(([x, y, d], i) => (
        <span
          key={i}
          aria-hidden="true"
          className="sleep-star absolute h-1.5 w-1.5 rounded-full bg-[#ffe8c7]"
          style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${d}s` }}
        />
      ))}
      <div aria-hidden="true" className="sleep-moon h-32 w-32 rounded-full bg-[#ffd9a0] shadow-[0_0_80px_20px_rgba(255,217,160,0.35)]" />
      <h1 className="text-3xl font-black sm:text-5xl">A TutoTV foi dormir</h1>
      <p className="text-xl font-semibold sm:text-2xl">Boa noite, {childName}</p>
    </main>
  );
}

import { VideoClock } from "./VideoClock";

interface Props {
  showClock?: boolean;
  nowMs?: number;
  timezone?: string;
}

/** Tela de Dormir: imagem em tela cheia, sem texto sobreposto (o texto já está na imagem). */
export function SleepScreen({ showClock = false, nowMs = 0, timezone = "America/Sao_Paulo" }: Props) {
  return (
    <section data-testid="sleep-screen" aria-label="A TutoTV foi dormir" className="fixed inset-0 z-40 overflow-hidden bg-[#050814]">
      <img
        src={`${import.meta.env.BASE_URL}sleeping.jpeg`}
        alt=""
        draggable={false}
        className="h-full w-full select-none object-contain landscape:object-cover"
      />
      {showClock && <VideoClock nowMs={nowMs} timezone={timezone} dim theme="night" />}
    </section>
  );
}

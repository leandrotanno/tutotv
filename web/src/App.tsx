import { ChannelGrid } from "./components/ChannelGrid";
import { SignalStatus } from "./components/SignalStatus";
import { useHealth } from "./hooks/useHealth";

export default function App() {
  const { state, retry } = useHealth();
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-4 py-8">
      <header>
        <h1 className="tv-logo">TutoTV</h1>
        <p className="mt-1 text-lg text-[var(--color-tv-cream)]">A TV que não para, direto dos anos 90.</p>
      </header>
      <main className="flex flex-col gap-6">
        <SignalStatus state={state} onRetry={retry} />
        {state === "success" && <ChannelGrid />}
      </main>
    </div>
  );
}

import { MainNav } from "./components/MainNav";
import { useRoute } from "./hooks/useRoute";
import { toHref } from "./lib/routes";
import { PlayerPage } from "./pages/PlayerPage";
import { SchedulePage } from "./pages/SchedulePage";

export default function App() {
  const { route, navigate } = useRoute();
  if (route === "/") return <PlayerPage onOpenGrade={() => navigate("/grade")} />;
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-4 py-8">
      <header>
        <h1 className="tv-logo">TutoTV</h1>
        <p className="mt-1 text-lg text-[var(--color-tv-cream)]">A TV que não para, direto dos anos 90.</p>
        <MainNav route={route} onNavigate={navigate} />
      </header>
      <main className="flex flex-col gap-6">
        {route === "/grade" && <SchedulePage />}
        {route === "unknown" && (
          <section className="tv-panel">
            <h2 className="tv-heading">Canal fora do ar</h2>
            <p className="mt-3 text-lg">Não encontramos esta página.</p>
            <a
              href={toHref("/")}
              onClick={(e) => {
                e.preventDefault();
                navigate("/");
              }}
              className="tv-nav-link mt-4"
            >
              Voltar para Ao vivo
            </a>
          </section>
        )}
      </main>
    </div>
  );
}

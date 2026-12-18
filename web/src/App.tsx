import { useRoute } from "./hooks/useRoute";
import { toHref } from "./lib/routes";
import { AdminPage } from "./pages/AdminPage";
import { PlayerPage } from "./pages/PlayerPage";

export default function App() {
  const { route, navigate } = useRoute();
  if (route === "/") return <PlayerPage onOpenAdmin={() => navigate("/admin")} />;
  if (route === "/admin") return <AdminPage onOpenTv={() => navigate("/")} />;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="tv-logo">TutoTV</h1>
      <p className="text-lg">Canal fora do ar. Não encontramos esta página.</p>
      <a
        href={toHref("/")}
        onClick={(e) => {
          e.preventDefault();
          navigate("/");
        }}
        className="tv-nav-link"
      >
        Voltar para a TV
      </a>
    </main>
  );
}

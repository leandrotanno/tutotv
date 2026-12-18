export interface HealthResponse {
  status: "ok";
  database: "ok";
}

export async function checkHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const base = import.meta.env.VITE_API_BASE_URL ?? "";
  const res = await fetch(`${base}/health`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  if (res.status !== 200) {
    throw new Error(`Resposta inesperada de /health: ${res.status}`);
  }
  const data: unknown = await res.json();
  if (
    typeof data !== "object" ||
    data === null ||
    (data as Record<string, unknown>).status !== "ok" ||
    (data as Record<string, unknown>).database !== "ok"
  ) {
    throw new Error("Payload de /health fora do contrato");
  }
  return { status: "ok", database: "ok" };
}

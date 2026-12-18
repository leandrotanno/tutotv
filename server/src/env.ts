import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// src/ ou dist/ -> server/
const serverDir = resolve(here, "..");

export function defaultEnvPaths(): string[] {
  return [
    resolve(process.cwd(), ".env"),
    resolve(serverDir, ".env"),
    resolve(serverDir, "..", ".env"),
  ];
}

export function parseEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    let value = rawValue.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    out[key] = value;
  }
  return out;
}

/**
 * Carrega do .env (CWD, server/.env, ../.env) todas as variáveis ausentes do ambiente
 * (YOUTUBE_API_KEY, ADMIN_PIN, SESSION_SECRET, TZ...). Nunca sobrescreve variáveis
 * existentes e não falha se não houver arquivo.
 */
export function loadEnv(
  env: NodeJS.ProcessEnv = process.env,
  paths: string[] = defaultEnvPaths(),
): void {
  for (const path of paths) {
    if (!existsSync(path)) continue;
    let content: string;
    try {
      content = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(parseEnv(content))) {
      if (env[key] === undefined) env[key] = value;
    }
  }
}

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEnv, parseEnv } from "../src/env.js";

const dir = () => mkdtempSync(join(tmpdir(), "tutotv-env-"));

describe("loadEnv", () => {
  it("lê YOUTUBE_API_KEY do .env", () => {
    const f = join(dir(), ".env");
    writeFileSync(f, '# c\nYOUTUBE_API_KEY="abc123"\nOUTRA=x\n');
    const env: NodeJS.ProcessEnv = {};
    loadEnv(env, [f]);
    expect(env.YOUTUBE_API_KEY).toBe("abc123");
  });

  it("não sobrescreve variável já presente", () => {
    const f = join(dir(), ".env");
    writeFileSync(f, "YOUTUBE_API_KEY=do-arquivo\n");
    const env: NodeJS.ProcessEnv = { YOUTUBE_API_KEY: "do-ambiente" };
    loadEnv(env, [f]);
    expect(env.YOUTUBE_API_KEY).toBe("do-ambiente");
  });

  it("não falha sem arquivo .env e respeita a ordem dos caminhos", () => {
    const d = dir();
    const a = join(d, "a.env");
    const b = join(d, "b.env");
    writeFileSync(a, "YOUTUBE_API_KEY=primeiro\n");
    writeFileSync(b, "YOUTUBE_API_KEY=segundo\n");
    const env: NodeJS.ProcessEnv = {};
    loadEnv(env, [join(d, "nao-existe.env"), a, b]);
    expect(env.YOUTUBE_API_KEY).toBe("primeiro");
    const empty: NodeJS.ProcessEnv = {};
    expect(() => loadEnv(empty, [join(d, "nada")])).not.toThrow();
    expect(empty.YOUTUBE_API_KEY).toBeUndefined();
  });

  it("carrega variáveis ausentes mesmo com YOUTUBE_API_KEY já definida, sem sobrescrever", () => {
    const f = join(dir(), ".env");
    writeFileSync(f, "YOUTUBE_API_KEY=arquivo\nADMIN_PIN=4321\nSESSION_SECRET=s\nTZ=UTC\n");
    const env: NodeJS.ProcessEnv = { YOUTUBE_API_KEY: "ambiente", TZ: "America/Sao_Paulo" };
    loadEnv(env, [f]);
    expect(env.YOUTUBE_API_KEY).toBe("ambiente");
    expect(env.TZ).toBe("America/Sao_Paulo");
    expect(env.ADMIN_PIN).toBe("4321");
    expect(env.SESSION_SECRET).toBe("s");
  });

  it("parseEnv trata export, aspas simples e comentários inline", () => {
    expect(parseEnv("export A='1 2'\nB=3 # c\n=x\n")).toEqual({ A: "1 2", B: "3" });
  });
});

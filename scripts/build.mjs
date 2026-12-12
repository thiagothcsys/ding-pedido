import { cp, rm, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
// O servidor roda como Worker (main no wrangler.toml); ele não pode ir
// dentro dos arquivos públicos servidos ao navegador.
await rm("dist/_worker.js", { force: true });
if (!existsSync("dist/index.html") || !existsSync("public/_worker.js")) {
  throw new Error("Build incompleto: faltou index.html ou _worker.js em public/");
}
console.log("Ding Pedido: build pronto em dist/");

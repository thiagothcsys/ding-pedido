import { cp, rm, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
if (!existsSync("dist/index.html") || !existsSync("dist/_worker.js")) {
  throw new Error("Build incompleto: faltou index.html ou _worker.js em public/");
}
console.log("Ding Pedido: build pronto em dist/");

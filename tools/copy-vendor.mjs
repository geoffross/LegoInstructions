// Copies the parts of pdf.js the browser needs into app/vendor (not committed).
import { cp, mkdir, rm } from "node:fs/promises";

const Source = "node_modules/pdfjs-dist";
const Target = "app/vendor";

await rm(Target, { recursive: true, force: true });
await mkdir(Target, { recursive: true });
// The legacy build keeps older iPads and tablets working.
for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  await cp(`${Source}/legacy/build/${file}`, `${Target}/${file}`);
}
for (const folder of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
  await cp(`${Source}/${folder}`, `${Target}/${folder}`, { recursive: true });
}
await cp(`${Source}/LICENSE`, `${Target}/LICENSE`);

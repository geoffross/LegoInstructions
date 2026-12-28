// Scans the PDF folder (read only) and writes library/catalogue.json plus cover images.
// Expects: <Category>/<set number> - LEGO <Theme> - <Title> (1 of 3).pdf
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { getSource } from "./settings.mjs";

const Source = await getSource();
const Output = "library";
const CoverWidth = 480;
const Assets = "node_modules/pdfjs-dist";

const slug = (text) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function parseName(fileName) {
  let title = fileName.replace(/\.pdf$/i, "").trim();
  let part = null;
  const partMatch = title.match(/\s*\((\d+) of (\d+)\)$/i);
  if (partMatch) {
    part = Number(partMatch[1]);
    title = title.slice(0, partMatch.index);
  }
  const numberMatch = title.match(/^(\d{3,7})\s*-\s*/);
  const number = numberMatch?.[1] ?? null;
  if (numberMatch) title = title.slice(numberMatch[0].length);
  title = title.replace(/^LEGO\b[^-]*-\s+/i, "").trim();
  return { number, title, part };
}

async function readPdf(file, coverFile) {
  const task = getDocument({
    data: new Uint8Array(await readFile(file)),
    cMapUrl: `${Assets}/cmaps/`,
    standardFontDataUrl: `${Assets}/standard_fonts/`,
    wasmUrl: `${Assets}/wasm/`,
    iccUrl: `${Assets}/iccs/`,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: CoverWidth / page.getViewport({ scale: 1 }).width });
    const { canvas } = pdf.canvasFactory.create(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    await writeFile(coverFile, await canvas.encode("jpeg", 82));
    return { pages: pdf.numPages, coverRatio: Number((viewport.width / viewport.height).toFixed(3)) };
  } finally {
    await task.destroy();
  }
}

await mkdir(`${Output}/covers`, { recursive: true });

// Unchanged PDFs reuse what was worked out last time.
const previous = new Map();
try {
  const old = JSON.parse(await readFile(`${Output}/catalogue.json`, "utf8"));
  for (const set of old.sets) for (const booklet of set.booklets) previous.set(booklet.file, booklet);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const files = (await readdir(Source, { recursive: true }))
  .filter((file) => /\.pdf$/i.test(file)).map((file) => file.replaceAll("\\", "/")).sort();
const groups = new Map();
const covers = new Set();
let failures = 0;

for (const file of files) {
  const fullPath = path.join(Source, file);
  const { size, mtimeMs } = await stat(fullPath);
  const version = `${size.toString(36)}-${Math.round(mtimeMs / 1000).toString(36)}`;
  const id = slug(file.replace(/\.pdf$/i, ""));
  const cover = `covers/${id}.jpg`;
  if (covers.has(cover)) throw new Error(`Two PDFs produce the same id "${id}"; rename one: ${file}`);
  let details = previous.get(file);
  const coverExists = await stat(`${Output}/${cover}`).then(() => true, () => false);
  if (!details || details.version !== version || !coverExists) {
    console.log(`Reading ${file}`);
    try {
      details = await readPdf(fullPath, `${Output}/${cover}`);
    } catch (error) {
      console.error(`  Skipped, could not be read: ${error.message}`);
      failures++;
      continue;
    }
  }
  covers.add(cover);
  const parsed = parseName(path.posix.basename(file));
  const category = file.includes("/") ? file.split("/")[0] : "Other";
  const key = parsed.number ? `${category}/${parsed.number}` : id;
  if (!groups.has(key)) groups.set(key, { category, number: parsed.number, booklets: [] });
  groups.get(key).booklets.push({
    parsed,
    booklet: { id, file, cover, size, version, pages: details.pages, coverRatio: details.coverRatio },
  });
}

const sets = [...groups.entries()].map(([key, group]) => {
  // "Creative Brick Box - Ghost" + "Creative Brick Box - Tiger" become one set with named booklets.
  const split = group.booklets.map(({ parsed }) => parsed.title.split(/\s+-\s+/));
  const shared = group.booklets.length > 1 && split.every((bits) => bits[0] === split[0][0]);
  const booklets = group.booklets.map(({ parsed, booklet }, index) => {
    const extra = shared ? split[index].slice(1).join(" - ") : "";
    const label = extra || (parsed.part ? `Book ${parsed.part}` : group.booklets.length > 1 ? "Main book" : "");
    return { ...booklet, label, part: parsed.part ?? 0 };
  }).sort((a, b) => a.part - b.part || (b.label === "Main book") - (a.label === "Main book") || a.label.localeCompare(b.label));
  return {
    id: slug(key),
    number: group.number,
    title: shared ? split[0][0] : group.booklets[0].parsed.title,
    category: group.category,
    booklets: booklets.map(({ part, ...rest }) => rest),
  };
}).sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));

await writeFile(`${Output}/catalogue.json`, JSON.stringify({ sets }, null, 1));
for (const file of await readdir(`${Output}/covers`)) {
  if (!covers.has(`covers/${file}`)) await rm(`${Output}/covers/${file}`);
}
console.log(`${sets.length} sets, ${covers.size} booklets, ${failures} skipped.`);
if (failures) process.exitCode = 1;

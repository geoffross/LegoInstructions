// Local preview: serves app/, the generated library/, and the PDFs straight from the source folder.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { getSource } from "./settings.mjs";

const Source = await getSource();
const Port = Number(process.env.PORT ?? 4280);
const Types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".pdf": "application/pdf",
  ".wasm": "application/wasm", ".svg": "image/svg+xml",
};
const Mounts = [["/library/pdfs/", Source], ["/library/", "library"], ["/", "app"]];

http.createServer(async (request, response) => {
  try {
    const url = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const [prefix, folder] = Mounts.find(([start]) => url.startsWith(start));
    const root = path.resolve(folder);
    const file = path.resolve(root, url.slice(prefix.length) || "index.html");
    if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) throw new Error("Outside root");
    const info = await stat(file);
    if (!info.isFile()) throw new Error("Not a file");
    const headers = {
      "Content-Type": Types[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "Accept-Ranges": "bytes", "Cache-Control": "no-cache",
    };
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (range) headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
    response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": info.size ? end - start + 1 : 0 });
    if (request.method === "HEAD" || !info.size) return response.end();
    const stream = createReadStream(file, { start, end });
    stream.on("error", () => response.destroy());
    response.on("close", () => stream.destroy());
    stream.pipe(response);
  } catch {
    response.writeHead(404).end("Not found");
  }
}).listen(Port, "127.0.0.1", () => console.log(`http://localhost:${Port}`));

import * as pdfjs from "./vendor/pdf.min.mjs";

const vendor = (name) => new URL(`vendor/${name}`, document.baseURI).href;
pdfjs.GlobalWorkerOptions.workerSrc = vendor("pdf.worker.min.mjs");

const $ = (id) => document.getElementById(id);
const Zooms = [1, 1.75, 2.75];
const MaxPixels = 12_000_000; // iPads refuse very large canvases
let current = null; // { set, book, task, pdf, page, ratio, cache }
const remembered = (key) => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
let zoom = Zooms[remembered("zoom")] ? remembered("zoom") : 0;
let layout = [1, 2].includes(remembered("layout")) ? remembered("layout") : null; // null = pick automatically
let drawId = 0;
let wakeLock = null;

async function keepAwake() {
  if (!current || document.visibilityState !== "visible" || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock?.request("screen");
    if (current) wakeLock = lock; else lock?.release();
  } catch { /* Not supported, or battery saver is on. */ }
}

function perView() {
  // Narrow screens hide the button, so a choice made there could not be undone.
  if (layout && $("layout").offsetParent) return layout;
  // Two pages only when they stay nearly as large as one would be.
  const width = $("stage").clientWidth;
  const height = $("stage").clientHeight;
  const one = Math.min(width / current.ratio, height);
  const two = Math.min(width / (current.ratio * 2), height);
  return two >= one * 0.8 ? 2 : 1;
}

// With two pages showing, the cover stands alone and then pages pair up as 2-3, 4-5...
function viewPages(page) {
  if (perView() === 1 || page === 1) return [page];
  const left = page - (page % 2);
  return left + 1 <= current.book.pages ? [left, left + 1] : [left];
}

function renderPage(state, number, count) {
  const width = $("stage").clientWidth;
  const height = $("stage").clientHeight;
  const key = `${number}/${count}/${zoom}/${width}x${height}/${devicePixelRatio}`;
  const cached = state.cache.get(key);
  if (cached) {
    state.cache.delete(key);
    state.cache.set(key, cached);
    return cached.promise;
  }
  const entry = { task: null, cancelled: false };
  entry.promise = (async () => {
    const page = await state.pdf.getPage(number);
    const natural = page.getViewport({ scale: 1 });
    const fit = Math.min(width / count / natural.width, height / natural.height) * Zooms[zoom];
    const cssWidth = Math.floor(natural.width * fit);
    const cssHeight = Math.floor(natural.height * fit);
    const density = Math.min(Math.max(devicePixelRatio, 1.5), Math.sqrt(MaxPixels / (cssWidth * cssHeight)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(cssWidth * density);
    canvas.height = Math.floor(cssHeight * density);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Page ${number}`);
    if (entry.cancelled) throw new Error("cancelled");
    entry.task = page.render({ canvas, viewport: page.getViewport({ scale: fit * density }) });
    await entry.task.promise;
    page.cleanup();
    return canvas;
  })();
  entry.promise.catch(() => { if (state.cache.get(key) === entry) state.cache.delete(key); });
  state.cache.set(key, entry);
  while (state.cache.size > 6) {
    const [oldKey, old] = state.cache.entries().next().value;
    state.cache.delete(oldKey);
    old.cancelled = true;
    old.task?.cancel();
  }
  return entry.promise;
}

async function draw() {
  const state = current;
  if (!state?.pdf) return;
  const id = ++drawId;
  const pages = viewPages(state.page);
  const { book, set } = state;
  const last = pages.at(-1);
  $("stage").classList.toggle("zoomed", zoom > 0);

  $("slider").value = state.page;
  $("counter").textContent = `${pages.join("-")} of ${book.pages}`;
  $("back").disabled = pages[0] === 1;
  $("next").disabled = last === book.pages;
  $("layout").textContent = perView() === 2 ? "One page" : "Two pages";
  $("zoom").textContent = zoom === Zooms.length - 1 ? "Zoom out" : "Zoom in";
  const following = set.booklets[set.booklets.indexOf(book) + 1];
  $("nextbook").hidden = !(following && last === book.pages);
  if (following) {
    $("nextbook").textContent = `Open ${following.label}`;
    $("nextbook").href = `#/read/${following.id}`;
  }
  try {
    // Reaching the end makes the book unread again.
    if (last === book.pages) localStorage.removeItem(`page:${book.id}`);
    else localStorage.setItem(`page:${book.id}`, state.page);
  } catch { /* private mode */ }
  history.replaceState(null, "", `#/read/${book.id}/${state.page}`);

  const slow = setTimeout(() => { if (id === drawId) $("message").textContent = "Loading page…"; }, 400);
  try {
    const canvases = await Promise.all(pages.map((number) => renderPage(state, number, pages.length)));
    if (id !== drawId || state !== current) return;
    if (canvases.length === 2) {
      const spine = document.createElement("div");
      spine.className = "spine";
      canvases.splice(1, 0, spine);
    }
    $("pages").replaceChildren(...canvases);
    $("message").textContent = "";
    $("stage").scrollTo(($("stage").scrollWidth - $("stage").clientWidth) / 2, 0);
    // Have the neighbouring pages ready so turning feels instant.
    if (zoom === 0) {
      if (last < book.pages) {
        const ahead = viewPages(last + 1);
        ahead.forEach((number) => renderPage(state, number, ahead.length).catch(() => {}));
      }
    }
  } catch (error) {
    if (id !== drawId || state !== current) return;
    console.error(error);
    $("pages").replaceChildren();
    $("message").textContent = "This page could not be loaded. Turn the page or reopen the book to try again.";
  } finally {
    clearTimeout(slow);
  }
}

function go(page) {
  if (!current?.pdf) return;
  const target = Math.min(Math.max(1, page), current.book.pages);
  if (target === current.page) return;
  current.page = target;
  draw();
}
const forward = () => current?.pdf && go(viewPages(current.page).at(-1) + 1);
const backward = () => {
  if (!current?.pdf) return;
  const first = viewPages(current.page)[0];
  if (first > 1) go(viewPages(first - 1)[0]);
};

export function closeBook() {
  if (!current) return;
  const { task, cache } = current;
  current = null;
  drawId++;
  for (const entry of cache.values()) { entry.cancelled = true; entry.task?.cancel(); }
  task.destroy();
  wakeLock?.release();
  wakeLock = null;
  if (document.fullscreenElement) document.exitFullscreen();
  $("resume").close();
  $("pages").replaceChildren();
  $("reader").hidden = true;
}

export async function openBook({ set, book, url, page, ask }) {
  if (current?.book === book) return go(page);
  const wasFull = document.fullscreenElement;
  if (current) {
    // Moving between books in a set: keep full screen on.
    const { task, cache } = current;
    for (const entry of cache.values()) { entry.cancelled = true; entry.task?.cancel(); }
    task.destroy();
  }
  drawId++;
  $("resume").close();
  $("reader").hidden = false;
  $("pages").replaceChildren();
  $("title").textContent = [set.number, set.title].filter(Boolean).join(" ");
  $("message").textContent = "Opening the book…";
  $("nextbook").hidden = true;
  $("slider").max = book.pages;
  $("siblings").replaceChildren(...(set.booklets.length > 1 ? set.booklets : []).map((other) => {
    const link = document.createElement("a");
    link.className = "button";
    link.href = `#/read/${other.id}`;
    link.textContent = other.label;
    if (other === book) link.setAttribute("aria-current", "true");
    return link;
  }));
  if (!wasFull) $("stage").focus({ preventScroll: true });

  // Fetch only the parts of the file that are needed for the pages being read.
  const task = pdfjs.getDocument({
    url, disableAutoFetch: true, disableStream: true, rangeChunkSize: 262144,
    cMapUrl: vendor("cmaps/"), standardFontDataUrl: vendor("standard_fonts/"),
    wasmUrl: vendor("wasm/"), iccUrl: vendor("iccs/"),
  });
  const state = { set, book, task, pdf: null, page: Math.min(Math.max(1, page), book.pages), ratio: book.coverRatio, cache: new Map() };
  current = state;
  keepAwake();
  if (ask) {
    // The saved page loads behind the question, so resuming is instant.
    $("resumetitle").textContent = `You were on page ${state.page} of ${book.pages}`;
    $("resumeyes").textContent = `Resume from page ${state.page}`;
    $("resume").showModal();
  }
  try {
    const pdf = await task.promise;
    // Page 2 is more typical of the book than the cover.
    const { width, height } = (await pdf.getPage(Math.min(2, pdf.numPages))).getViewport({ scale: 1 });
    if (state !== current) return;
    state.pdf = pdf;
    state.ratio = width / height;
    draw();
  } catch (error) {
    if (state !== current) return;
    console.error(error);
    $("message").textContent = "This book could not be opened. Check your connection, then go back to Home and try again.";
  }
}

$("next").onclick = forward;
$("back").onclick = backward;
$("slider").oninput = () => { $("counter").textContent = `${$("slider").value} of ${current.book.pages}`; };
$("slider").onchange = () => { if (Number($("slider").value) === current.page) draw(); else go(Number($("slider").value)); };
$("layout").onclick = () => {
  if (!current?.pdf) return;
  layout = perView() === 2 ? 1 : 2;
  remember("layout", layout);
  draw();
};
$("zoom").onclick = () => {
  zoom = (zoom + 1) % Zooms.length;
  remember("zoom", zoom);
  draw();
};
$("resumeyes").onclick = () => $("resume").close();
$("resumeno").onclick = () => {
  $("resume").close();
  if (current.pdf) go(1); else current.page = 1;
};
$("full").hidden = !document.fullscreenEnabled;
$("full").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $("reader").requestFullscreen()).catch(() => {});
document.addEventListener("fullscreenchange", () => {
  $("full").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});
document.addEventListener("visibilitychange", keepAwake);

document.addEventListener("keydown", (event) => {
  if (!current || $("resume").open || event.ctrlKey || event.metaKey || event.altKey || event.target === $("slider")) return;
  const onControl = event.target.closest?.("button, a");
  if (["ArrowRight", "PageDown"].includes(event.key) || (event.key === " " && !onControl)) forward();
  else if (["ArrowLeft", "PageUp"].includes(event.key)) backward();
  else if (event.key === "Home") go(1);
  else if (event.key === "End") go(current.book.pages);
  else if (event.key === "Escape" && !document.fullscreenElement) location.hash = "#/";
  else return;
  event.preventDefault();
});

// Swipe or tap the sides to turn pages, unless zoomed in and panning around.
let touch = null;
$("stage").addEventListener("pointerdown", (event) => {
  touch = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
});
$("stage").addEventListener("pointercancel", () => { touch = null; });
$("stage").addEventListener("pointerup", (event) => {
  if (!touch || !event.isPrimary || zoom > 0 || (visualViewport?.scale ?? 1) > 1.05) return;
  const dx = event.clientX - touch.x;
  const dy = event.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? forward() : backward();
  if (Math.hypot(dx, dy) > 10) return;
  const box = $("stage").getBoundingClientRect();
  const across = (event.clientX - box.left) / box.width;
  if (across > 0.6) forward();
  else if (across < 0.4) backward();
});

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(draw, 150);
}).observe($("stage"));

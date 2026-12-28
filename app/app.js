import { closeBook, openBook } from "./reader.js";

const $ = (id) => document.getElementById(id);
const Local = ["localhost", "127.0.0.1"].includes(location.hostname);
let base = "";
let sets = [];
let category = "";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const fileUrl = (book, file) =>
  `${base}/${file.split("/").map(encodeURIComponent).join("/")}?v=${book.version}`;

// The page to resume from, or 0 for a book that is unread or was read to the end.
function savedPage(book) {
  try {
    const page = Number(localStorage.getItem(`page:${book.id}`)) || 0;
    return page > 1 && page < book.pages ? page : 0;
  } catch { return 0; }
}

function bookCard(set, book) {
  const item = element("li", "book");
  const open = element("a", "open");
  const page = savedPage(book);
  open.href = `#/read/${book.id}`;
  const cover = element("span", "cover");
  const image = element("img");
  image.src = fileUrl(book, book.cover);
  image.alt = "";
  image.loading = "lazy";
  image.width = 480;
  image.height = Math.round(480 / book.coverRatio);
  cover.append(image);
  const progress = page ? `on page ${page} of ${book.pages}` : `${book.pages} pages`;
  open.append(cover, element("span", "name", [set.title, book.label.replace(" ", "\u00a0")].filter(Boolean).join(", ")),
    element("span", "facts", [set.number, progress].filter(Boolean).join(" · ")));
  item.append(open);
  if (set.booklets.length > 1) {
    const linked = element("a", "button linked", `See all ${set.booklets.length} books`);
    linked.href = `#/set/${set.id}`;
    linked.setAttribute("aria-label", `See all ${set.booklets.length} books for ${set.title}`);
    item.append(linked);
  }
  return item;
}

function section(title, entries) {
  const node = element("section");
  const list = element("ul", "grid");
  list.append(...entries.map(([set, book]) => bookCard(set, book)));
  node.append(element("h2", "", title), list);
  return node;
}

function showHome(setId) {
  const single = sets.find((set) => set.id === setId);
  const words = $("search").value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = single ? [single] : sets.filter((set) => {
    const text = `${set.number ?? ""} ${set.title} ${set.category} ${set.booklets.map((b) => b.label).join(" ")}`.toLowerCase();
    return (!category || set.category === category) && words.every((word) => text.includes(word));
  });
  const names = [...new Set(sets.map((set) => set.category))];
  $("categories").replaceChildren(...["", ...names].map((name) => {
    const button = element("button", "", name || "All");
    button.type = "button";
    button.setAttribute("aria-pressed", String(!single && category === name));
    button.onclick = () => {
      category = name;
      if (single) location.hash = "#/"; else showHome();
      [...$("categories").children].find((b) => b.textContent === (name || "All"))?.focus();
    };
    return button;
  }));

  const pairs = (list) => list.flatMap((set) => set.booklets.map((book) => [set, book]));
  const sections = [];
  if (single) {
    sections.push(section([single.number, single.title].filter(Boolean).join(" "), pairs(matches)));
  } else {
    if (!category && !words.length) {
      const started = pairs(sets).filter(([, book]) => savedPage(book));
      if (started.length) sections.push(section("Keep building", started));
    }
    for (const name of names) {
      const inCategory = matches.filter((set) => set.category === name);
      if (inCategory.length) sections.push(section(name, pairs(inCategory)));
    }
  }
  $("sections").replaceChildren(...sections);
  $("status").textContent = matches.length ? "" : "No sets match. Try a shorter name, or choose All.";
}

function route() {
  let [, view, id, page] = location.hash.split("/");
  if (view === "read") {
    const set = sets.find((candidate) => candidate.booklets.some((book) => book.id === id));
    if (set) {
      const book = set.booklets.find((candidate) => candidate.id === id);
      $("home").hidden = true;
      document.title = `${set.title} - Lego Instructions`;
      // A page in the address means a refresh or a shared link, so go straight there.
      const resume = Number(page) ? 0 : savedPage(book);
      openBook({ set, book, url: fileUrl(book, book.file), page: Number(page) || resume || 1, ask: resume > 0 });
      return;
    }
  }
  closeBook();
  $("home").hidden = false;
  document.title = "Lego Instructions";
  showHome(view === "set" ? id : undefined);
}

try {
  const config = Local ? { libraryUrl: "/library" } : await (await fetch("config.json", { cache: "no-cache" })).json();
  if (!config.libraryUrl) throw new Error("libraryUrl is not set");
  base = `${config.libraryUrl}`.replace(/\/$/, "");
  const response = await fetch(`${base}/catalogue.json`, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Catalogue returned ${response.status}`);
  sets = (await response.json()).sets;
  for (const set of sets) for (const book of set.booklets) book.file = `pdfs/${book.file}`;
  $("search").oninput = () => {
    if (location.hash.startsWith("#/set/")) history.replaceState(null, "", "#/");
    showHome();
  };
  addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
  route();
} catch (error) {
  console.error(error);
  $("status").textContent = "The instructions could not be loaded. Check your connection and refresh the page.";
}

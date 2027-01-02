// Catalogue filtering: search words, one job group, free/x402 toggles and a country. While words are
// typed the matches are one flat list, best first (lib/catalogue-search.ts); nothing typed is sent.
// Reads and writes the query string so a filtered view can be linked (/tools?job=web&free=1).
// With no filter, each job group opens at its first few tools behind a "Show all" button; any
// filter shows every match. Moves cards and toggles hidden and attributes.
import { createCatalogueSearch, type CatalogueItem } from "../lib/catalogue-search.ts";

const root = document.querySelector<HTMLElement>("[data-catalogue]");
if (root) {
  const form = root.querySelector<HTMLFormElement>("[data-catalogue-form]")!;
  const q = form.querySelector<HTMLInputElement>("#q")!;
  const country = form.querySelector<HTMLSelectElement>("#country")!;
  const free = form.querySelector<HTMLInputElement>('input[name="free"]')!;
  const x402 = form.querySelector<HTMLInputElement>('input[name="x402"]')!;
  const jobs = Array.from(form.querySelectorAll<HTMLButtonElement>("[data-job]"));
  const groups = Array.from(root.querySelectorAll<HTMLElement>("[data-group]"));
  const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-list] > li"));
  const count = root.querySelector<HTMLElement>("[data-count]")!;
  const empty = root.querySelector<HTMLElement>("[data-empty]")!;
  const clear = root.querySelector<HTMLButtonElement>("[data-clear]")!;
  const results = root.querySelector<HTMLElement>("[data-results]")!;
  const resultList = results.querySelector<HTMLElement>("ul")!;
  const bar = count.parentElement!;
  // Where each card belongs when no search is active, in the page's own order.
  const homes = rows.map((row) => ({ row, list: row.parentElement! }));
  const items = rows.map((row) => {
    const link = row.querySelector("a")!;
    const slug = link.getAttribute("href")!.split("/").pop()!;
    const name = row.querySelector(".card-tool-name")!.textContent!;
    const { description = "", category = "", geography, tags, extraText = "" } = row.dataset;
    const searchTags: string[] = JSON.parse(tags ?? "[]");
    return {
      row, type: "capability" as const, slug, name, description, category,
      geography: geography ?? null, search_tags: searchTags,
      text: [name, slug, description, category, ...searchTags, extraText].join(" ").toLowerCase(),
    } satisfies CatalogueItem & { row: HTMLElement };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const search = createCatalogueSearch(items);
  let listed = false;
  const opened = new Set<string>();
  let job = "";

  const params = new URLSearchParams(location.search);
  q.value = params.get("q") ?? "";
  job = params.get("job") ?? "";
  free.checked = params.get("free") === "1";
  x402.checked = params.get("x402") === "1";
  country.value = params.get("country") ?? "";
  if (!jobs.some((c) => c.dataset.job === job)) job = "";

  function apply() {
    const typed = q.value.trim();
    const filtering = !!typed || !!job || free.checked || x402.checked || !!country.value;
    const passes = (r: HTMLElement) =>
      (!job || r.dataset.job === job) &&
      (!free.checked || r.dataset.free === "1") &&
      (!x402.checked || r.dataset.x402 === "1") &&
      (!country.value || r.dataset.country === country.value);
    const found = typed ? search(typed, (i) => passes(i.row)).map((i) => i.row) : rows.filter(passes);
    const shownRows = new Set(found);
    for (const r of rows) r.hidden = !shownRows.has(r);
    if (typed) for (const r of found) resultList.append(r);
    else if (listed) for (const h of homes) h.list.append(h.row);
    listed = !!typed;
    results.hidden = !typed || found.length === 0;
    const n = found.length;
    for (const g of groups) {
      const shown = g.querySelectorAll("[data-list] > li:not([hidden])").length;
      g.hidden = shown === 0;
      const collapse = !filtering && !opened.has(g.dataset.group!);
      g.toggleAttribute("data-collapsed", collapse);
      const more = g.querySelector<HTMLButtonElement>("[data-more]");
      if (more) more.hidden = !collapse;
    }
    jobs.forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.job === job)));
    count.textContent = `${n.toLocaleString("en-GB")} ${n === 1 ? "tool" : "tools"}${n === rows.length ? "" : ` of ${rows.length.toLocaleString("en-GB")}`}`;
    empty.hidden = n > 0;
    clear.hidden = !filtering;
    const next = new URLSearchParams();
    if (q.value.trim()) next.set("q", q.value.trim());
    if (job) next.set("job", job);
    if (free.checked) next.set("free", "1");
    if (x402.checked) next.set("x402", "1");
    if (country.value) next.set("country", country.value);
    const qs = next.toString();
    history.replaceState(null, "", qs ? `?${qs}${location.hash}` : `${location.pathname}${location.hash}`);
  }

  // Below the two-column width the filters sit above the list, so a search or a job tap would change
  // nothing on screen. The page's scroll-padding keeps the count clear of the sticky header.
  function showResults() {
    if (!matchMedia("(max-width: 1023.98px)").matches) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    bar.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  }

  jobs.forEach((c) => c.addEventListener("click", () => { job = c.dataset.job ?? ""; apply(); showResults(); }));
  groups.forEach((g) => g.querySelector("[data-more]")?.addEventListener("click", () => {
    opened.add(g.dataset.group!);
    apply();
    // Keep focus in the group: the first tool that was hidden.
    g.querySelector<HTMLElement>("[data-extra] a")?.focus();
  }));
  [free, x402, country].forEach((el) => el.addEventListener("change", apply));
  let timer: ReturnType<typeof setTimeout> | undefined;
  q.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(apply, 250);
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); apply(); showResults(); });
  clear.addEventListener("click", () => {
    q.value = ""; job = ""; free.checked = false; x402.checked = false; country.value = "";
    apply();
    q.focus();
  });
  apply();
  // Arriving from a search link. Back and reload keep the place the reader was at.
  const arrival = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (params.get("q") && arrival?.type === "navigate" && !location.hash) showResults();
}

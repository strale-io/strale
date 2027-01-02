// /check-a-list: key → file → price → start → progress → download, over /v1/lists.
// The key is held like /topup holds it: sessionStorage, this tab only, sent nowhere but the API.
// The server keeps every list, so a reload or another day finds it under "Your lists".
import { canContinue, deletedOn, downloadName, paidFor, quoteLine, quoteNotes, rowWords, statusWords, type List } from "../lib/check-a-list.ts";
import { centsToEur, friendlyError, type ApiErrorBody } from "../lib/wallet.ts";

const SESSION_KEY = "strale_topup_api_key"; // shared with /topup, so topping up and coming back works
const POLL_MS = 2_500;

const root = document.querySelector<HTMLElement>("[data-lists]");
if (root) {
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const api = root.dataset.api!;
  const maxBytes = Number(root.dataset.maxBytes);

  const keyForm = $<HTMLFormElement>("[data-key-form]");
  const keyInput = $<HTMLInputElement>("#list-key");
  const upload = $<HTMLFormElement>("[data-upload]");
  const fileInput = $<HTMLInputElement>("#list-file");
  const column = $<HTMLSelectElement>("#list-column");
  const current = $("[data-current]");
  const start = $<HTMLButtonElement>("[data-start]");
  const download = $<HTMLButtonElement>("[data-download]");
  const stop = $<HTMLButtonElement>("[data-stop]");
  const remove = $<HTMLButtonElement>("[data-delete]");
  const topup = $("[data-topup]");
  const another = $<HTMLButtonElement>("[data-another]");

  let key = "";
  let list: List | null = null;
  /** Names of files uploaded in this tab, for the download's name. */
  const names = new Map<string, string>();
  /** The upload priced in this tab and not started: pricing again replaces it. */
  let unstarted: string | null = null;
  let busy = false;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let announced = "";

  // ---------- talking to the API ----------
  class ApiError extends Error {
    constructor(readonly status: number, readonly body: (ApiErrorBody & { details?: { columns?: string[] } }) | null, fallback: string) {
      super(friendlyError(body, fallback));
    }
  }
  const OFFLINE = "Could not reach Strale. Check your connection and try again.";
  /** The API takes 5 calls a second per key and runs nothing it refuses for that, so a refusal is waited out. */
  const MAX_TRIES = 5;
  async function call(path: string, init: RequestInit = {}, attempt = 1): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${api}/v1${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${key}` } });
    } catch {
      throw new ApiError(0, null, OFFLINE);
    }
    if (res.ok) return res;
    const body = await res.json().catch(() => null);
    const wait = res.status === 429 ? body?.details?.retry_after_seconds : undefined;
    if (typeof wait === "number" && wait <= 2 && attempt < MAX_TRIES) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      return call(path, init, attempt + 1);
    }
    throw new ApiError(res.status, body, "Something went wrong. Please try again.");
  }
  const post = (path: string, body?: unknown) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const listOf = async (res: Promise<Response>) => ((await (await res).json()) as { list: List }).list;

  // ---------- small DOM helpers ----------
  const message = (el: HTMLElement, text: string) => { el.querySelector("span")!.textContent = text; el.hidden = !text; };
  /** One action at a time. Only the pressed button shows it. */
  async function during(button: HTMLButtonElement, errorAt: HTMLElement, work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    button.setAttribute("aria-busy", "true");
    button.querySelector<HTMLElement>("[data-spinner]")!.hidden = false;
    message(errorAt, "");
    try {
      await work();
    } catch (err) {
      message(errorAt, err instanceof Error ? err.message : OFFLINE);
      if (err instanceof ApiError && err.body?.error_code === "insufficient_balance") topup.hidden = false;
      if (err instanceof ApiError && err.status === 401) forgetKey("That API key did not work. Check it and try again.");
    } finally {
      busy = false;
      button.removeAttribute("aria-busy");
      button.querySelector<HTMLElement>("[data-spinner]")!.hidden = true;
    }
  }
  const currentError = $("[data-current-error]");

  // ---------- key ----------
  async function useKey(candidate: string) {
    key = candidate;
    await refreshAccount();
    sessionStorage.setItem(SESSION_KEY, key);
    $("[data-key-entry]").hidden = true;
    $("[data-key-active]").hidden = false;
    upload.hidden = false;
  }
  function forgetKey(reason = "") {
    key = "";
    unstarted = null;
    sessionStorage.removeItem(SESSION_KEY);
    show(null);
    keyInput.value = "";
    $("[data-key-entry]").hidden = false;
    $("[data-key-active]").hidden = true;
    $("[data-history]").hidden = true;
    upload.hidden = true;
    message($("[data-key-error]"), reason);
    keyInput.focus();
  }
  async function refreshAccount() {
    const [wallet, lists] = await Promise.all([call("/wallet/balance"), call("/lists")]);
    $("[data-balance]").textContent = centsToEur(((await wallet.json()) as { balance_cents: number }).balance_cents);
    renderHistory(((await lists.json()) as { lists: List[] }).lists);
  }
  function renderHistory(lists: List[]) {
    const template = document.querySelector<HTMLTemplateElement>("#list-row")!;
    $("[data-history]").hidden = lists.length === 0;
    $("[data-history-rows]").replaceChildren(...lists.map((l) => {
      const li = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
      const words = rowWords(l);
      li.querySelector("[data-title]")!.textContent = words.title;
      li.querySelector("[data-meta]")!.textContent = words.meta;
      const open = li.querySelector("button")!;
      open.setAttribute("aria-label", `Open ${words.title}, ${words.meta}`);
      open.addEventListener("click", () => { if (!busy) show(l, true); });
      return li;
    }));
  }

  // ---------- the list on show ----------
  function show(next: List | null, focus = false) {
    clearTimeout(poll);
    topup.hidden = next?.stop_reason !== "insufficient_balance";
    list = next;
    current.hidden = !next;
    message(currentError, "");
    if (!next) return;
    render(next);
    if (focus) {
      $("[data-current-title]").focus({ preventScroll: true });
      current.scrollIntoView({ block: "start" });
    }
    if (next.status === "running") schedulePoll();
  }
  function render(l: List) {
    const quoted = l.status === "quoted";
    const words = quoted ? { title: "3. The price", body: quoteLine(l) } : statusWords(l);
    $("[data-current-title]").textContent = words.title;
    $("[data-current-body]").textContent = words.body;
    $("[data-quote]").hidden = !quoted;
    if (quoted) {
      $("[data-quote-column]").textContent = l.column.name ?? `Column ${l.column.number}`;
      $("[data-quote-paid]").textContent = paidFor(l);
      const notes = quoteNotes(l);
      $("[data-quote-notes]").hidden = notes.length === 0;
      $("[data-quote-notes]").replaceChildren(...notes.map((t) => Object.assign(document.createElement("li"), { textContent: t })));
    }
    const progress = $<HTMLProgressElement>("[data-progress]");
    progress.hidden = quoted;
    progress.max = l.checks;
    progress.value = l.checked + l.failed;
    $("[data-running-note]").hidden = l.status !== "running";
    start.hidden = !(quoted || canContinue(l));
    start.querySelector("[data-label]")!.textContent = quoted ? `Start, pay at most ${centsToEur(l.max_total_price_cents)}` : "Continue";
    download.hidden = !l.file_url || l.checked + l.failed === 0;
    download.querySelector("[data-label]")!.textContent = l.status === "done" ? "Download" : "Download what is done";
    stop.hidden = l.status !== "running";
    remove.hidden = l.status === "running";
    another.hidden = l.status === "running";
    const until = $("[data-deleted-on]");
    until.hidden = quoted;
    until.textContent = `This file and its answers are deleted on ${deletedOn(l)}.`;
    // Spoken once per change of state, not on every poll.
    const state = `${l.id} ${words.title}`;
    if (!quoted && announced !== state) $("[data-announce]").textContent = `${words.title}. ${words.body}`;
    announced = state;
  }
  function schedulePoll(ms = POLL_MS) {
    clearTimeout(poll);
    poll = setTimeout(async () => {
      const id = list?.id;
      if (!id || busy) return schedulePoll();
      try {
        const now = await listOf(call(`/lists/${id}`));
        if (list?.id !== id) return;
        list = now;
        render(now);
        if (now.status === "running") schedulePoll();
        else await refreshAccount();
      } catch {
        // The list runs on the server whatever this page sees; ask again, more slowly.
        if (list?.id === id && key) schedulePoll(POLL_MS * 4);
      }
    }, ms);
  }

  // ---------- events ----------
  keyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    void during(keyForm.querySelector("button")!, $("[data-key-error]"), async () => {
      await useKey(keyInput.value.trim());
      keyInput.value = "";
      $("[data-upload-title]").focus();
    });
  });
  $("[data-clear-key]").addEventListener("click", () => { if (!busy) forgetKey(); });

  const offerColumns = (names: string[] | undefined, chosen?: number) => {
    $("[data-column-field]").hidden = !names;
    column.replaceChildren(...(names ?? []).map((name, i) => new Option(name, String(i + 1), false, i + 1 === chosen)));
  };
  /** Another file or another check is a new question: the columns on offer belong to the last one. */
  const startOver = () => { offerColumns(undefined); message($("[data-upload-error]"), ""); };
  fileInput.addEventListener("change", startOver);
  upload.querySelectorAll('input[name="check"]').forEach((r) => r.addEventListener("change", startOver));

  async function price() {
    const file = fileInput.files?.[0];
    if (!file) { fileInput.focus(); throw new Error("Choose a CSV file first."); }
    if (file.size > maxBytes) throw new Error("The file is larger than 1 MB. Split it and upload the parts.");
    const check = new FormData(upload).get("check") as string;
    const wanted = $("[data-column-field]").hidden ? "" : `&column=${encodeURIComponent(column.value)}`;
    const before = unstarted;
    try {
      const quote = await listOf(call(`/lists?check=${check}${wanted}`, { method: "POST", headers: { "Content-Type": "text/csv" }, body: file }));
      names.set(quote.id, file.name);
      unstarted = quote.id;
      offerColumns((quote.columns?.length ?? 0) > 1 ? quote.columns : undefined, quote.column.number);
      show(quote, true);
    } catch (err) {
      show(null);
      if (err instanceof ApiError && err.body?.details?.columns) offerColumns(err.body.details.columns);
      throw err;
    } finally {
      if (unstarted === before) unstarted = null;
      // Not waited for: a click on Start in the meantime would do nothing.
      void (before ? post(`/lists/${before}/delete`) : Promise.resolve()).catch(() => {}).then(refreshAccount).catch(() => {});
    }
  }
  upload.addEventListener("submit", (e) => {
    e.preventDefault();
    void during(upload.querySelector("button")!, $("[data-upload-error]"), price);
  });
  column.addEventListener("change", () => {
    if (list?.status === "quoted") { show(null); message($("[data-upload-error]"), ""); }
  });

  start.addEventListener("click", () => during(start, currentError, async () => {
    const l = list!;
    show(await listOf(post(`/lists/${l.id}/start`, { max_total_price_cents: l.max_total_price_cents })), true);
    if (unstarted === l.id) unstarted = null;
    fileInput.value = "";
    startOver();
    // So that "Your lists" does not go on saying "Not started".
    void refreshAccount().catch(() => {});
  }));
  stop.addEventListener("click", () => during(stop, currentError, async () => {
    show(await listOf(post(`/lists/${list!.id}/stop`)), true);
    void refreshAccount().catch(() => {});
  }));
  download.addEventListener("click", () => during(download, currentError, async () => {
    const l = list!;
    const blob = await (await call(`/lists/${l.id}/file`)).blob();
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: downloadName(l, names.get(l.id)) });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }));
  remove.addEventListener("click", () => {
    const l = list!;
    if (!confirm(`Delete this file${l.status === "quoted" ? "" : " and its answers"}? This cannot be undone.`)) return;
    void during(remove, currentError, async () => {
      await post(`/lists/${l.id}/delete`);
      if (unstarted === l.id) {
        unstarted = null;
        fileInput.value = "";
        startOver();
      }
      show(null);
      await refreshAccount();
      $("[data-announce]").textContent = "Deleted.";
      $("[data-upload-title]").focus();
    });
  });
  another.addEventListener("click", () => {
    if (busy) return;
    show(null);
    fileInput.value = "";
    startOver();
    $("[data-upload-title]").focus();
  });

  // A key already in this tab, from here or from /topup. A list still running is opened at once.
  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved) {
    keyInput.value = saved;
    void during(keyForm.querySelector("button")!, $("[data-key-error]"), async () => {
      await useKey(saved);
      keyInput.value = "";
      const running = ((await (await call("/lists")).json()) as { lists: List[] }).lists.find((l) => l.status === "running");
      if (running) show(running);
    });
  }
}

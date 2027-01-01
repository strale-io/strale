// /new-key: ask for a code by email, then swap it for a new key. The address, the code and the key
// live only in this page's DOM: nothing is written to storage, a cookie or the address.
import { cleanCode, confirmErrorMessage, requestErrorMessage } from "../lib/new-key.ts";

const root = document.querySelector<HTMLElement>("[data-new-key]");
if (root) {
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const api = root.dataset.api!;
  const support = root.dataset.support!;
  const ttl = Number(root.dataset.ttl);
  const views = { ask: find("[data-ask-view]"), code: find("[data-code-view]"), done: find("[data-done-view]") };
  const askForm = find<HTMLFormElement>("[data-ask-form]");
  const codeForm = find<HTMLFormElement>("[data-code-form]");
  const askEmail = find<HTMLInputElement>("#new-key-email");
  const codeEmail = find<HTMLInputElement>("#new-key-code-email");
  const code = find<HTMLInputElement>("#new-key-code");
  const sent = find("[data-sent]");
  const keyEl = find("[data-key]");
  const copy = find<HTMLButtonElement>("[data-key-copy]");
  const copyStatus = find("[data-key-copy-status]");
  let busy = false;
  let apiKey = "";

  const show = (name: keyof typeof views) => {
    for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
    showError(askForm, "");
    showError(codeForm, "");
    views[name].focus();
  };
  const showError = (form: HTMLFormElement, message: string) => {
    const error = form.querySelector<HTMLElement>("[data-error]")!;
    error.querySelector("span")!.textContent = message;
    error.hidden = !message;
  };
  /** One request at a time, whichever form it came from: fields and buttons wait for the answer. */
  const setBusy = (form: HTMLFormElement, on: boolean) => {
    busy = on;
    form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((el) => { el.disabled = on; });
    form.querySelector('button[type="submit"]')!.toggleAttribute("aria-busy", on);
    form.querySelector<HTMLElement>("[data-spinner]")!.hidden = !on;
  };
  const post = (path: string, body: Record<string, string>) => fetch(`${api}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  // The browser's own required / type=email check runs before submit.
  askForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const email = askEmail.value.trim();
    setBusy(askForm, true);
    showError(askForm, "");
    try {
      const res = await post("/v1/auth/recover", { email });
      if (res.ok) {
        codeEmail.value = email;
        sent.querySelector("strong")!.textContent = email;
        sent.hidden = false;
        show("code");
      } else showError(askForm, requestErrorMessage(res.status, support));
    } catch {
      showError(askForm, "Could not reach the server. Please try again.");
    }
    setBusy(askForm, false);
  });

  codeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const body = { email: codeEmail.value.trim(), token: cleanCode(code.value) };
    setBusy(codeForm, true);
    showError(codeForm, "");
    let status: number | null = null;
    try {
      const res = await post("/v1/auth/recover/confirm", body);
      if (res.ok) apiKey = ((await res.json()) as { api_key?: string }).api_key ?? "";
      else status = res.status;
    } catch { /* No usable answer: the message below says the key may have changed. */ }
    setBusy(codeForm, false);
    if (!apiKey) return showError(codeForm, confirmErrorMessage(status, ttl));
    code.value = "";
    keyEl.textContent = apiKey;
    show("done");
  });

  find("[data-have-code]").addEventListener("click", () => {
    codeEmail.value = askEmail.value.trim();
    sent.hidden = true;
    show("code");
  });
  find("[data-new-code]").addEventListener("click", () => {
    askEmail.value = codeEmail.value.trim();
    code.value = "";
    show("ask");
  });

  copy.addEventListener("click", async () => {
    const text = copy.querySelector("span")!;
    const icon = copy.querySelector("use")!;
    try {
      await navigator.clipboard.writeText(apiKey);
      text.textContent = "Copied";
      icon.setAttribute("href", "#i-check");
      copyStatus.textContent = "API key copied to clipboard";
    } catch {
      text.textContent = "Copy failed";
      icon.setAttribute("href", "#i-error");
      copyStatus.textContent = "Could not copy; select the key and copy it manually";
    }
    setTimeout(() => {
      text.textContent = "Copy";
      icon.setAttribute("href", "#i-copy");
      copyStatus.textContent = "";
    }, 2000);
  });
}

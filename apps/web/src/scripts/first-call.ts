// The first call on /signup. It runs a free tool with the new key from a button, shows the answer,
// and puts the key into the copyable calls. The key goes only into this page and the Authorization
// header of the call: never into an address, storage, a log or analytics.
import { firstCallOutcome, KEY_PLACEHOLDER, type DoAnswer, type FirstCallOutcome } from "../lib/first-call.ts";
import { track } from "./analytics";

const TIMEOUT_MS = 30_000;

export function setUpFirstCall(root: HTMLElement, opts: { api: string; support: string; apiKey: string }): void {
  const { api, support, apiKey } = opts;
  const section = root.querySelector<HTMLElement>("[data-first-call]");
  if (!section) return;
  const button = section.querySelector<HTMLButtonElement>("[data-first-call-run]")!;
  const label = button.querySelector<HTMLElement>("[data-label]")!;
  const spinner = button.querySelector<HTMLElement>("[data-spinner]")!;
  const status = section.querySelector<HTMLElement>("[data-first-call-status]")!;
  const output = section.querySelector<HTMLElement>("[data-first-call-output]")!;
  const body = section.dataset.body!;
  const slug = section.dataset.slug!;

  fillKey(root, apiKey);

  const show = (outcome: FirstCallOutcome) => {
    status.hidden = false;
    status.classList.toggle("notice-success", outcome.ok);
    status.classList.toggle("notice-danger", !outcome.ok);
    status.querySelector("use")!.setAttribute("href", outcome.ok ? "#i-check" : "#i-error");
    status.querySelector("p")!.textContent = outcome.message;
    output.hidden = !outcome.ok;
    if (outcome.ok) output.querySelector("code")!.textContent = JSON.stringify(outcome.output, null, 2);
  };

  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-busy", "true");
    spinner.hidden = false;
    label.textContent = "Running…";
    status.hidden = true;
    output.hidden = true;
    track("tool_run_started", slug);
    let code: number | null = null;
    let answer: DoAnswer | null = null;
    try {
      const res = await fetch(`${api}/v1/do`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // An answer that is not JSON still has a status to go by.
      answer = (await res.json().catch(() => null)) as DoAnswer | null;
      code = res.status;
    } catch { /* No answer: firstCallOutcome says so. */ }
    const outcome = firstCallOutcome(code, answer, support);
    show(outcome);
    track(outcome.ok ? "tool_run_completed" : "tool_run_failed", slug);
    spinner.hidden = true;
    label.textContent = "Run it again";
    button.removeAttribute("aria-disabled");
    button.removeAttribute("aria-busy");
  });
}

/** Text nodes only, so the key can never become markup. */
function fillKey(root: HTMLElement, apiKey: string): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.includes(KEY_PLACEHOLDER)) node.nodeValue = node.nodeValue.replaceAll(KEY_PLACEHOLDER, apiKey);
  }
}

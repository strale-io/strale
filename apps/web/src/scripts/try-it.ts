// "Try it" for free tools: sends the visitor's inputs to POST /v1/do with no key
// and shows the answer. The API accepts browser calls only from
// the origins in ALLOWED_ORIGINS (apps/api/src/app.ts), so on any other origin this
// reports that plainly instead of failing silently.
import { track } from "./analytics";
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
// Phones turn typed quotes curly. Only for text that did not parse: curly quotes inside a value are valid.
const parseInputs = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(text.replace(/[\u201C-\u201F]/g, '"'));
  }
};
const form = document.querySelector<HTMLFormElement>("[data-try]");
if (form) {
  const status = form.querySelector<HTMLElement>("[data-try-status]")!;
  const out = form.querySelector<HTMLElement>("[data-try-output]")!;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const field = form.querySelector<HTMLTextAreaElement>("textarea")!;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (button.getAttribute("aria-disabled") === "true") return;
    // Before anything can fail, so an earlier answer never stays under a new message.
    out.hidden = true;
    out.textContent = "";
    let inputs: unknown;
    try {
      inputs = parseInputs(field.value);
    } catch {
      field.setAttribute("aria-invalid", "true");
      // defaultValue is the example the page was built with, whatever has been typed since.
      status.textContent = `The inputs are not valid JSON. Fix them and run again. Example: ${JSON.stringify(JSON.parse(field.defaultValue))}`;
      return;
    }
    field.removeAttribute("aria-invalid");
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-busy", "true");
    status.textContent = "Running…";
    track("tool_run_started", form.dataset.slug);
    try {
      const res = await fetch(`${form.dataset.api}/v1/do`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability_slug: form.dataset.slug, inputs }),
      });
      const raw = await res.text();
      let body: { message?: string; details?: { fix?: string }; result?: { status?: string } } | null = null;
      try {
        body = JSON.parse(raw);
      } catch {
        /* not JSON: show it as text */
      }
      out.textContent = body ? JSON.stringify(body, null, 2) : raw.slice(0, 2000);
      out.hidden = false;
      // The API's fix says what to do; its message is in the response shown below.
      const problem = body?.details?.fix ?? `The API answered ${res.status}: ${body?.message ?? "see the response below"}`;
      status.textContent = res.ok ? "Done. Nothing was charged." : `${sentence(problem)} Nothing was charged.`;
      track(res.ok && body?.result?.status === "completed" ? "tool_run_completed" : "tool_run_failed", form.dataset.slug);
    } catch {
      status.textContent = "This page could not reach the API from your browser. Copy the API call below and run it instead.";
      track("tool_run_failed", form.dataset.slug);
    } finally {
      button.removeAttribute("aria-disabled");
      button.removeAttribute("aria-busy");
    }
  });
}

export {};

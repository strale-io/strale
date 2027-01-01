const { version } = require("../package.json");
const {
  cleanApiKey,
  errorOnRetry,
  idempotencyKeyFor,
  isAlreadyRunning,
  isFailedReplay,
  lostAnswer,
  mayHaveBeenCharged,
  neverSent,
  nothingWasSent,
  saysWhatHappened,
  stillRunning,
  strangeAnswer,
  withoutApiKey,
} = require("./charge-safety");

const BASE = "https://api.strale.io";
const AGAIN = "Run this step again";
// This app runs only fixed checks. None of them returns posts, so the exception about posts is left out.
const NO_POSTS = "";
const COLLECT = `${AGAIN} with the same inputs and this idempotency_key to use anything an earlier run already paid for.`;
const EARLIER_CHECK_PAID = `An earlier check of this run finished and was charged. ${AGAIN} with the same inputs and this idempotency_key to use its result without a second charge.`;
// How many recorded failures of one check a repeated run steps over.
const MAX_ATTEMPTS = 10;

const KEY_FIELD_REFUSED =
  "The idempotency_key field must hold one key, without a label, spaces, line breaks, colons or brackets. Nothing was sent. Paste only the key from the earlier error, or empty the field for a new paid run.";

/**
 * The key in the Idempotency Key field, also when it was pasted with its
 * label, quotes or brackets. Undefined when the field is empty.
 */
function pastedKey(value) {
  const field = (value ?? "").toString().trim();
  if (!field) return undefined;
  const key = field
    .replace(/^["'`(<[{]*(?:idempotency[\s_-]*)?key["'`]*\s*[:=]\s*/i, "")
    .replace(/^["'`(<[{]+|["'`)>\]}.,;]+$/g, "");
  if (!key || /[\s:=()<>[\]{}"'`]/.test(key)) throw new Error(KEY_FIELD_REFUSED);
  return key;
}

function apiKey(z, bundle) {
  try {
    return cleanApiKey(bundle.authData.api_key);
  } catch (err) {
    throw new z.errors.ExpiredAuthError(
      `${err.message} Reconnect Strale with a valid API key.`
    );
  }
}

/** Sends one request. `data` is undefined when the body is not JSON. */
async function send(z, bundle, path, { body, headers, timeout = 25000 } = {}) {
  const key = apiKey(z, bundle);
  const r = await z.request({
    url: `${BASE}${path}?src=zapier`,
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${key}`,
      "X-Strale-Client": `zapier-strale/${version}`,
      ...headers,
    },
    ...(body ? { body, redirect: "manual" } : {}),
    skipThrowForStatus: true,
    timeout,
  });
  let data;
  try {
    data = r.json;
  } catch {
    data = undefined;
  }
  return { status: r.status, headers: r.headers, data, key };
}

/** The Zapier error for an answer of 400 or higher. `final`: never let Zapier run the step again by itself. */
function errorFor(z, { status, headers, data, key }, { note, final } = {}) {
  const b = data && typeof data === "object" ? data : {};
  const message = withoutApiKey(
    [
      b.message || "Strale could not complete this request.",
      b.details?.fix || b.details?.next_step,
      note,
    ]
      .filter(Boolean)
      .join(" "),
    key
  );
  if (
    status === 401 ||
    ["invalid_api_key", "invalid_key", "key_revoked", "key_expired"].includes(
      b.error_code
    )
  )
    return new z.errors.ExpiredAuthError(
      `${message} Reconnect Strale with a valid API key.`
    );
  if (final) return new z.errors.HaltedError(message);
  if (status === 429) {
    if (b.details?.retryable === false)
      return new z.errors.HaltedError(
        [message, b.error_code].filter(Boolean).join(" ")
      );
    const delay = Number(
      b.details?.retry_after_seconds ??
        b.retry_after ??
        headers.get("retry-after")
    );
    return new z.errors.ThrottledError(
      message,
      Number.isFinite(delay) && delay > 0 ? delay : 60
    );
  }
  if (
    (b.retryable ?? b.details?.retryable) === false ||
    (status < 500 && (b.retryable ?? b.details?.retryable) !== true)
  )
    return new z.errors.HaltedError(message);
  return new z.errors.Error(
    message,
    b.error_code || "StraleUnavailable",
    status
  );
}

/** A free read. */
async function request(z, bundle, path, timeout) {
  const answer = await send(z, bundle, path, { timeout });
  if (answer.status >= 400) throw errorFor(z, answer);
  return answer.data;
}

/**
 * The paid checks of one action run. They share one idempotency key: each
 * check sends it with its own name added. A run that ends without a result
 * gives the key, and the same step run again with it collects what was already
 * paid for and runs only what is missing.
 *
 * Whenever a check may have been charged, the error is a HaltedError. Zapier
 * can replay other errors by itself, with a new key, and that pays again.
 */
class PaidRun {
  constructor(z, bundle, deadline) {
    this.z = z;
    this.bundle = bundle;
    this.deadline = deadline;
    try {
      const given = pastedKey(bundle.inputData.idempotency_key);
      this.repeated = given !== undefined;
      this.key = idempotencyKeyFor(given);
    } catch (err) {
      throw new z.errors.HaltedError(this.text(err.message));
    }
    this.paid = false;
  }

  /** The words the user sees: the field's own label, and never the API key. */
  text(message) {
    return withoutApiKey(
      message.replaceAll("idempotency_key", "Idempotency Key"),
      (this.bundle.authData.api_key ?? "").trim()
    );
  }

  withKey(message) {
    return `${this.text(message)} Idempotency Key: ${this.key}`;
  }

  halt(message) {
    return new this.z.errors.HaltedError(this.withKey(message));
  }

  /** Ends the run on something that was not charged itself. A repeated run keeps its key. */
  stop(message) {
    if (this.paid) return this.halt(`${message} ${EARLIER_CHECK_PAID}`);
    if (this.repeated) return this.halt(`${message} ${COLLECT}`);
    return new this.z.errors.HaltedError(this.text(message));
  }

  timeout() {
    return Math.max(1, Math.min(20000, this.deadline - Date.now()));
  }

  async check(slug, inputs) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (Date.now() >= this.deadline)
        throw this.stop(
          "The action time limit was reached before the next check could start."
        );
      const suffix = attempt === 1 ? "" : `-${attempt}`;
      const data = await this.post(slug, inputs, `${this.key}-${slug}${suffix}`);
      // The earlier run of this check failed and was not charged: run it anew.
      if (isFailedReplay(data)) continue;
      // A repeated key is answered with the flat record of the earlier run.
      const result = await this.finish(data.result ?? data);
      this.paid = true;
      return result;
    }
    throw this.stop(
      "This check failed each time it ran with this idempotency_key, and those runs were not charged. To run it anew, empty the idempotency_key field."
    );
  }

  /** Sends the check and returns an answer that says what happened to it. */
  async post(slug, inputs, idempotencyKey) {
    const { z, bundle } = this;
    apiKey(z, bundle); // Refuses an unusable key before anything is sent.
    const timeout = this.timeout();
    let answer;
    try {
      answer = await send(z, bundle, "/v1/do", {
        body: {
          capability_slug: slug,
          inputs,
          max_price_cents: 100,
          timeout_seconds: 20,
        },
        headers: { "Idempotency-Key": idempotencyKey },
        timeout,
      });
    } catch (err) {
      if (neverSent(err)) {
        const message = nothingWasSent(err, this.repeated, AGAIN);
        if (this.repeated) throw this.halt(message);
        throw this.stop(message);
      }
      const lost =
        err?.type === "request-timeout" ? { name: "TimeoutError" } : err;
      const seconds = Math.ceil(timeout / 1000);
      throw this.halt(
        mayHaveBeenCharged(lostAnswer(lost, seconds * 1000), AGAIN, NO_POSTS)
      );
    }

    const { status, data } = answer;
    // Strale refuses these before it runs a check.
    const refused = status === 401 || status === 429;
    if (!refused && !saysWhatHappened(status, data))
      throw this.halt(mayHaveBeenCharged(strangeAnswer(status), AGAIN, NO_POSTS));
    if (status < 400) return data;

    const code = data?.error_code ?? "";
    if (isAlreadyRunning(code))
      throw this.halt(errorOnRetry(code, data?.details, AGAIN, NO_POSTS).note);
    if (this.repeated) {
      const retry = errorOnRetry(code, data?.details, AGAIN, NO_POSTS);
      if (retry?.replaces)
        throw this.halt(
          `${retry.note} To run a new paid check, empty the idempotency_key field.`
        );
      if (retry)
        throw errorFor(z, answer, {
          note: this.withKey(retry.note),
          final: true,
        });
    }
    throw this.paid
      ? errorFor(z, answer, {
          note: this.withKey(EARLIER_CHECK_PAID),
          final: true,
        })
      : errorFor(z, answer);
  }

  /** Waits for a check that is still running. Polling never sends it again. */
  async finish(result) {
    const { z, bundle } = this;
    const id = result?.transaction_id;
    const polled = result?.status === "executing";
    while (
      result?.status === "executing" &&
      id &&
      Date.now() < this.deadline - 1500
    ) {
      try {
        result = await request(
          z,
          bundle,
          `/v1/transactions/${encodeURIComponent(id)}`,
          this.timeout()
        );
      } catch (err) {
        const advice = `Strale transaction ${id} was accepted.`;
        const expired = err.name === "ExpiredAuthError";
        let reason = "The submitted check could not be read.";
        if (expired) reason = err.message;
        else if (
          ["AppError", "HaltedError", "ThrottledError"].includes(err.name)
        ) {
          try {
            reason = JSON.parse(err.message).message || reason;
          } catch {
            reason = err.message;
          }
        }
        const message = mayHaveBeenCharged(`${reason} ${advice}`, AGAIN, NO_POSTS);
        throw expired
          ? new z.errors.ExpiredAuthError(this.withKey(message))
          : this.halt(message);
      }
      if (result?.status === "executing")
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (result?.status === "completed" && result.output) return result;

    const what = `Strale transaction ${
      id || "(ID unavailable)"
    } has not completed successfully.`;
    if (result?.status === "failed") {
      throw this.stop(
        [what, "It was not charged.", result.details?.fix]
          .filter(Boolean)
          .join(" ")
      );
    }
    throw this.halt(
      polled && result?.status === "executing"
        ? stillRunning(
            `${what} It is still running and is already paid for.`,
            AGAIN,
            NO_POSTS
          )
        : mayHaveBeenCharged(what, AGAIN, NO_POSTS)
    );
  }
}

module.exports = { request, PaidRun };

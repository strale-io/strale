// Pure logic behind /topup and /signup, carried over from strale-frontend's TopUp.tsx and
// Signup.tsx so the browser scripts stay thin and the rules are tested (test/functional-pages.test.ts).
// No DOM and no Node imports: this module runs in the browser.

export interface WalletBalance {
  balance_cents: number;
  currency: string;
}

export type WalletTransactionType = "top_up" | "top_up_bonus" | "bonus_reversal" | "credit_reversal" | "purchase" | "trial_credit" | "refund";

export interface WalletTransaction {
  id: string;
  amount_cents: number;
  type: WalletTransactionType;
  description: string | null;
  created_at: string;
  /** The call this entry paid for. Absent from an older API, null where there is no call. */
  transaction_id?: string | null;
  tool_slug?: string | null;
  tool_name?: string | null;
}

export interface ApiErrorBody {
  error_code?: string;
  message?: string;
  details?: unknown;
}

/** Selected first, in EUR cents; one of SUGGESTED_TOPUP_CENTS (code-facts, the API's list). */
export const DEFAULT_SUGGESTED_CENTS = 2500;

/** `€12.50`, sign dropped: callers add + or − themselves, as the old page did. */
export function centsToEur(cents: number): string {
  return `€${(Math.abs(cents) / 100).toFixed(2)}`;
}

/** The API's own message first, then its error code, then the caller's fallback. */
export function friendlyError(body: ApiErrorBody | null, fallback: string): string {
  if (!body) return fallback;
  if (body.message) return body.message;
  if (body.error_code) return `Error: ${body.error_code}`;
  return fallback;
}

export const SERVER_UNREACHABLE = "Could not reach the server. Please try again.";

/**
 * What to show for a failed request. Our own errors carry a sentence for the visitor. The
 * browser's do not: no connection is a TypeError ("Failed to fetch"), and an answer that is
 * not JSON is a SyntaxError.
 */
export function requestErrorText(e: unknown): string {
  return e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) ? e.message : SERVER_UNREACHABLE;
}

export const TRANSACTION_LABEL: Record<WalletTransactionType, string> = {
  top_up: "Top-up",
  top_up_bonus: "Top-up bonus",
  bonus_reversal: "Bonus taken back",
  credit_reversal: "Top-up taken back",
  purchase: "Purchase",
  trial_credit: "Trial credit",
  refund: "Refund",
};

/** What one row of activity is called: the tool, else the ledger's own text, else the kind of entry. */
export function activityTitle(tx: WalletTransaction): string {
  // The text on every debit of a single call; it says nothing to a customer.
  const note = tx.description === "Sync capability reservation captured" ? "Tool call" : tx.description;
  return tx.tool_name || note || TRANSACTION_LABEL[tx.type] || tx.type;
}

/**
 * The record's page on this site, from POST /v1/transactions/:id/audit-token. Built from the token
 * rather than from the answer's audit_url, so the visitor always stays on the site they are on.
 */
export function recordPath(transactionId: string, body: unknown): string | null {
  const { token, expires_at } = (body ?? {}) as { token?: unknown; expires_at?: unknown };
  if (typeof token !== "string" || !token || typeof expires_at !== "number") return null;
  return `/audit/${encodeURIComponent(transactionId)}?${new URLSearchParams({ token, expires_at: String(expires_at) })}`;
}

export function isCredit(type: WalletTransactionType): boolean {
  return type === "top_up" || type === "top_up_bonus" || type === "trial_credit" || type === "refund";
}

export interface BonusTier {
  min_cents: number;
  percent: number;
}

/** The bonus a top-up earns, rounded down: the API's rule (apps/api/src/lib/topup-bonus.ts). Tiers highest first. */
export function bonusFor(cents: number | null, tiers: readonly BonusTier[]): number {
  if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) return 0;
  const tier = tiers.find((t) => cents >= t.min_cents);
  return tier ? Math.floor((cents * tier.percent) / 100) : 0;
}

/** Thresholds offered for auto top-up, in EUR cents; €10 is selected first. */
export const AUTO_TOPUP_THRESHOLDS_CENTS = [500, 1000, 2500, 5000];
export const DEFAULT_AUTO_TOPUP_THRESHOLD_CENTS = 1000;

/** The `auto_topup` part of POST /v1/wallet/topup: refill by the amount being paid now. */
export function autoTopUpRequest(enabled: boolean, thresholdCents: number, amountCents: number): { auto_topup?: { threshold_cents: number; amount_cents: number } } {
  return enabled ? { auto_topup: { threshold_cents: thresholdCents, amount_cents: amountCents } } : {};
}

export interface AutoTopUpStatus {
  enabled: boolean;
  threshold_cents: number | null;
  amount_cents: number | null;
  card: { brand: string | null; last4: string | null } | null;
  last_status: string | null;
  last_error: string | null;
}

/** One line for the page: what auto top-up will do, or why it stopped. */
export function autoTopUpSummary(st: AutoTopUpStatus): string {
  if (st.enabled && st.card && st.threshold_cents !== null && st.amount_cents !== null) {
    const card = st.card.last4 ? `the card ending ${st.card.last4}` : "your saved card";
    return `On: when your balance falls below ${centsToEur(st.threshold_cents)}, ${card} is charged ${centsToEur(st.amount_cents)}.`;
  }
  if (st.last_status === "failed") return "Off: the last charge was declined, so auto top-up switched itself off. Top up above to save a card again.";
  return "Off.";
}

// Validate the raw string before rounding: Math.round(euros * 100) always yields an integer,
// so an integer check after rounding could never fire and "10.009" would become €10.01.
const CUSTOM_AMOUNT_RE = /^\d+([.,]\d{1,2})?$/;

/** A custom amount in EUR, typed by the visitor, as integer cents; null when it is not a valid amount. */
export function parseCustomEuros(raw: string): number | null {
  const s = raw.trim();
  if (!CUSTOM_AMOUNT_RE.test(s)) return null;
  const euros = parseFloat(s.replace(",", "."));
  if (!Number.isFinite(euros)) return null;
  return Math.round(euros * 100);
}

/** The error to show for an amount, or "" when it may go to checkout. Bounds are the API's (wallet.ts); `autoMax` applies only with auto top-up ticked. */
export function validateAmount(cents: number | null, opts: { custom: boolean; raw: string; min: number; max: number; autoMax?: number }): string {
  if (cents === null) {
    return opts.raw.trim() && opts.custom ? "Enter an amount like 25 or 25.50 (max 2 decimal places)." : "Enter an amount.";
  }
  if (cents < opts.min) return `Minimum top-up is ${centsToEur(opts.min)}.`;
  if (cents > opts.max) return `Maximum top-up is ${centsToEur(opts.max)}.`;
  if (opts.autoMax !== undefined && cents > opts.autoMax) {
    return `Automatic top-up is limited to ${centsToEur(opts.autoMax)} at a time. Choose a lower amount, or untick it to pay once.`;
  }
  return "";
}

/**
 * Latest-request-wins, one counter per kind of request (balance, transactions, key check),
 * exactly as the old page's balanceReqGen / transactionsReqGen / applyReqGen refs.
 * A response may touch the page (its data, its error AND its loading flag) only while it is
 * still the newest request of its kind; a data request must also still be for the active key.
 */
export class RequestGate {
  private gen = 0;
  begin(): number {
    return ++this.gen;
  }
  isLatest(ticket: number): boolean {
    return this.gen === ticket;
  }
}

/** Holds the key whose data the page shows, so a slow answer for key A never lands on key B. */
export class ActiveKey {
  value = "";
}

/** A guard for one data request: newest of its kind, and still for the key now active. */
export function currentGuard(gate: RequestGate, active: ActiveKey, key: string): { ticket: number; isCurrent: () => boolean } {
  const ticket = gate.begin();
  return { ticket, isCurrent: () => gate.isLatest(ticket) && active.value === key };
}

/**
 * Where to send the browser after POST /v1/wallet/topup: the response's checkout_url, and only
 * when it is an https: address. The old page followed any value; a non-https value is refused.
 */
export function checkoutRedirect(body: unknown): { url: string } | { error: string } {
  const raw = (body as { checkout_url?: unknown } | null)?.checkout_url;
  if (typeof raw !== "string" || !raw) return { error: "Checkout session was created but no payment URL was returned." };
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return { url: u.href };
  } catch {
    // fall through
  }
  return { error: "Checkout session was created but the payment URL is not a secure address, so this page did not follow it." };
}

/** POST /v1/auth/register body: email always, name only when given (Signup.tsx). */
export function registerBody(email: string, name: string): { email: string; name?: string } {
  return { email, ...(name ? { name } : {}) };
}

/** What the signup form says for a failed registration, by status and the API's `details.reason`. */
export function registerErrorMessage(status: number, support: string, reason?: unknown): string {
  if (status === 409) return "An account with this email already exists. We sent your first key in your welcome email.";
  if (status === 400 && reason === "no_mail_exchanger") return "This address cannot receive email. Check the part after the @.";
  if (status === 400 && reason === "disposable_domain") return "Temporary email addresses do not work here. Please use your own.";
  if (status === 400) return "Please enter a valid email address.";
  if (status === 429) return "Too many attempts. Please wait a moment.";
  return `Something went wrong. Please try again or contact support at ${support}.`;
}

export interface RegisterResponse {
  api_key?: string;
  wallet_balance_cents?: number;
  /** Older response shape; the API sends wallet_balance_cents now. */
  balance?: string;
  trial_credits?: { granted: boolean; reason?: string; message?: string };
}

/**
 * The opening balance to show after signup, from the response itself. The old page showed
 * `data.balance || "2.00"`, but the API has sent wallet_balance_cents instead of balance since
 * WP11, so it showed €2.00 even when the trial credit was withheld. Null when the response
 * states no balance: then the page states none.
 */
export function openingBalance(r: RegisterResponse): string | null {
  if (typeof r.wallet_balance_cents === "number") return centsToEur(r.wallet_balance_cents);
  if (typeof r.balance === "string" && r.balance) return `€${r.balance}`;
  return null;
}

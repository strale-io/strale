import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { nextCronRuns, parseCronSchedule } from "../lib/cron-schedule.js";

const FIELD_NAMES = ["minute", "hour", "day of month", "month", "day of week"];
const MONTH_NAMES = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

registerCapability("cron-explain", async (input: CapabilityInput) => {
  const cronExpression = ((input.cron_expression as string) ?? (input.cron as string) ?? (input.task as string) ?? "").trim();
  if (!cronExpression) throw new Error("'cron_expression' is required.");

  // Next runs are computed in UTC only; a requested timezone is reported, never applied.
  const requestedTimezone = typeof input.timezone === "string" ? input.timezone.trim() : "";
  const timezoneApplied = !requestedTimezone || requestedTimezone.toUpperCase() === "UTC";
  const numNext = Math.min((input.num_next as number) ?? 5, 20);

  const parts = cronExpression.split(/\s+/);
  if (parts.length < 5 || parts.length > 7) {
    return {
      output: {
        cron_expression: cronExpression,
        is_valid: false,
        error: "Cron expression must have 5-7 fields.",
        explanation: null,
        next_runs: [],
        field_breakdown: [],
      },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
    };
  }

  const read = parseCronSchedule(parts);
  if ("problem" in read && !mayBeAnotherDialect(parts)) {
    throw inputRefusal(
      `'cron_expression' must be readable field by field. ${read.problem}`,
      "cron_expression",
      "Send 'cron_expression' as minute, hour, day of month, month and day of week, for example */15 9-17 * * 1-5.",
    );
  }

  // Explain each field
  const schedule = "schedule" in read && parts.length === 5 ? read.schedule : null;
  const explanation = explainCron(parts, schedule?.eitherDay ?? false);
  const nextRuns = schedule ? nextCronRuns(schedule, numNext) : [];

  return {
    output: {
      cron_expression: cronExpression,
      is_valid: true,
      explanation,
      timezone: "UTC",
      ...(requestedTimezone
        ? {
            requested_timezone: requestedTimezone,
            timezone_applied: timezoneApplied,
            ...(timezoneApplied ? {} : { timezone_note: `Timezone '${requestedTimezone}' is not applied: next_runs are computed and shown in UTC.` }),
          }
        : {}),
      next_runs: nextRuns.map((d) => d.toISOString()),
      field_breakdown: parts.slice(0, 5).map((p, i) => ({
        field: FIELD_NAMES[i],
        value: p,
        meaning: explainField(p, i),
      })),
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});

/**
 * Six and seven fields, and L, W and #, belong to other cron dialects (see the
 * limitations). Those are explained as before, without run times. No dialect
 * has a step below 1.
 */
function mayBeAnotherDialect(parts: string[]): boolean {
  const steps = parts.flatMap((part) => part.split(",")).filter((item) => item.includes("/")).map((item) => Number(item.split("/")[1]));
  if (steps.some((step) => !(step >= 1))) return false;
  return parts.length > 5 || parts.some((part) => /(?:^|\d|[A-Z]{3})L|W$|#/i.test(part));
}

function explainCron(parts: string[], eitherDay: boolean): string {
  const [min, hour, dom, month, dow] = parts;
  const pieces: string[] = [];

  // Time
  if (min === "*" && hour === "*") {
    pieces.push("Every minute");
  } else if (min.includes("/")) {
    const interval = min.split("/")[1];
    pieces.push(`Every ${interval} minutes`);
  } else if (hour === "*") {
    pieces.push(`At minute ${min} of every hour`);
  } else if (min === "0" && !hour.includes(",") && !hour.includes("/") && !hour.includes("-")) {
    pieces.push(`At ${hour}:00`);
  } else {
    pieces.push(`At ${hour}:${min.padStart(2, "0")}`);
  }

  // Day of month
  if (dom !== "*" && dom !== "?") {
    if (dom.includes(",")) {
      pieces.push(`on days ${dom} of the month`);
    } else if (dom.includes("-")) {
      pieces.push(`on days ${dom} of the month`);
    } else if (dom.includes("/")) {
      pieces.push(`every ${dom.split("/")[1]} days`);
    } else {
      pieces.push(`on day ${dom} of the month`);
    }
  }

  // Month
  if (month !== "*") {
    if (month.includes(",")) {
      const months = month.split(",").map((m) => MONTH_NAMES[Number(m)] ?? m);
      pieces.push(`in ${months.join(", ")}`);
    } else if (month.includes("-")) {
      const [s, e] = month.split("-");
      pieces.push(`from ${MONTH_NAMES[Number(s)] ?? s} to ${MONTH_NAMES[Number(e)] ?? e}`);
    } else {
      pieces.push(`in ${MONTH_NAMES[Number(month)] ?? month}`);
    }
  }

  // Day of week
  if (dow !== "*" && dow !== "?") {
    if (dow.includes(",")) {
      const days = dow.split(",").map((d) => DAY_NAMES[Number(d)] ?? d);
      pieces.push(`on ${days.join(", ")}`);
    } else if (dow.includes("-")) {
      const [s, e] = dow.split("-");
      pieces.push(`${DAY_NAMES[Number(s)] ?? s} through ${DAY_NAMES[Number(e)] ?? e}`);
    } else {
      pieces.push(`on ${DAY_NAMES[Number(dow)] ?? dow}`);
    }
  }

  // Both day fields set: cron runs when either one matches.
  if (eitherDay) {
    const inWeek = pieces.pop()!;
    pieces[1] += ` or ${inWeek}`;
  }

  return pieces.join(", ");
}

function explainField(value: string, fieldIndex: number): string {
  if (value === "*" || value === "?") return "every value";
  if (value.includes("/")) {
    const [start, step] = value.split("/");
    return `every ${step} starting at ${start === "*" ? "0" : start}`;
  }
  if (value.includes(",")) return `at values: ${value}`;
  if (value.includes("-")) return `range ${value}`;

  if (fieldIndex === 3 && MONTH_NAMES[Number(value)]) return MONTH_NAMES[Number(value)];
  if (fieldIndex === 4 && DAY_NAMES[Number(value)]) return DAY_NAMES[Number(value)];
  return `at ${value}`;
}

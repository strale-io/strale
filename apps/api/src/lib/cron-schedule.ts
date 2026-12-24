/**
 * When a standard five-field cron expression runs, in UTC.
 *
 * Each field is read once into the set of values it allows, and the search for
 * run times has a fixed end, so the work is bounded for every input.
 */

const FIELDS = [
  { name: "minute", min: 0, max: 59, names: [] },
  { name: "hour", min: 0, max: 23, names: [] },
  { name: "day of month", min: 1, max: 31, names: [] },
  { name: "month", min: 1, max: 12, names: ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] },
  // 7 is Sunday too; it is folded into 0 after parsing.
  { name: "day of week", min: 0, max: 7, names: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] },
] as const;

/** The rarest schedule, 29 February, can be eight years apart (around 2100); 40 years covers five of them. */
const MAX_DAYS_AHEAD = 40 * 366;

export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  /** Both day fields restricted: standard cron then runs when EITHER matches. */
  eitherDay: boolean;
}

/** Read the first five fields, or say which one is not standard cron. */
export function parseCronSchedule(parts: readonly string[]): { schedule: CronSchedule } | { problem: string } {
  const sets: Array<Set<number>> = [];
  for (const [i, field] of FIELDS.entries()) {
    const values = parseField(parts[i] ?? "", field);
    if (!values) return { problem: `The ${field.name} field must use values from ${field.min} to ${field.max}, ranges that go from low to high, and steps of 1 or more.` };
    sets.push(values);
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = sets as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (daysOfWeek.delete(7)) daysOfWeek.add(0);
  return {
    schedule: { minutes, hours, daysOfMonth, months, daysOfWeek, eitherDay: !isOpen(parts[2]!) && !isOpen(parts[4]!) },
  };
}

/** The next run times after `from`. Fewer than `count` only when the schedule never comes round that often (31 February). */
export function nextCronRuns(schedule: CronSchedule, count: number, from = new Date()): Date[] {
  const runs: Date[] = [];
  const hours = [...schedule.hours].sort((a, b) => a - b);
  const minutes = [...schedule.minutes].sort((a, b) => a - b);
  const day = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  for (let ahead = 0; ahead < MAX_DAYS_AHEAD && runs.length < count; ahead++, day.setUTCDate(day.getUTCDate() + 1)) {
    if (!runsOnDay(schedule, day)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const run = new Date(day.getTime() + (hour * 60 + minute) * 60_000);
        if (run > from && runs.length < count) runs.push(run);
      }
    }
  }
  return runs;
}

function runsOnDay(schedule: CronSchedule, day: Date): boolean {
  if (!schedule.months.has(day.getUTCMonth() + 1)) return false;
  const inMonth = schedule.daysOfMonth.has(day.getUTCDate());
  const inWeek = schedule.daysOfWeek.has(day.getUTCDay());
  return schedule.eitherDay ? inMonth || inWeek : inMonth && inWeek;
}

const isOpen = (field: string) => field.startsWith("*") || field.startsWith("?");

function parseField(text: string, field: (typeof FIELDS)[number]): Set<number> | null {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^(\*|\?|[A-Z]{3}|\d+)(?:-([A-Z]{3}|\d+))?(?:\/(\d+))?$/i.exec(part);
    if (!match) return null;
    const [, first, last, stepText] = match;
    const open = first === "*" || first === "?";
    if (open && last !== undefined) return null;
    const step = stepText === undefined ? 1 : Number(stepText);
    const start = open ? field.min : valueOf(first!, field);
    if (start === null) return null;
    // "5/15" means from 5 to the end; a bare "5" means 5 only. A week ends on
    // Saturday: "1/2" is Monday, Wednesday and Friday, not also Sunday as 7.
    const lastValue = Math.max(start, field.name === "day of week" ? 6 : field.max);
    const end = open || (last === undefined && stepText !== undefined) ? lastValue : last === undefined ? start : valueOf(last, field);
    if (end === null || start > end || step < 1) return null;
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

function valueOf(text: string, field: (typeof FIELDS)[number]): number | null {
  const named = (field.names as readonly string[]).indexOf(text.toUpperCase());
  const value = named >= 0 ? named + field.min : /^\d+$/.test(text) ? Number(text) : NaN;
  return value >= field.min && value <= field.max ? value : null;
}

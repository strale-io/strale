/**
 * Which results a bundle step can read, from the definition alone. A step reads
 * what the groups before its own returned (executeSolution in
 * solution-executor.ts), so a reference to a step of its own group, or of a
 * later one, never gets a value. `steps` are in step order.
 */
export interface GroupedStep { stepOrder: number; parallelGroup: number | null }

/** Where the step's group starts. Groups run in the order of their first step. */
const groupStart = (steps: readonly GroupedStep[], { stepOrder, parallelGroup }: GroupedStep) =>
  parallelGroup === null ? stepOrder : Math.min(...steps.filter((s) => s.parallelGroup === parallelGroup).map((s) => s.stepOrder));

const STEP_REF = /^\$steps\[(\d+)\]/;

/** Why the step at `index` cannot read `ref`, or null when it can. */
export function unreadableRef(steps: readonly GroupedStep[], index: number, ref: string): string | null {
  const step = steps[index]!;
  if (ref === "$all_results") {
    return step.parallelGroup !== null && steps.some((s) => s !== step && s.parallelGroup === step.parallelGroup)
      ? `$all_results leaves out the other steps of parallel group ${step.parallelGroup}, which run at the same time`
      : null;
  }
  const match = STEP_REF.exec(ref);
  if (!match) return null;
  const source = steps[Number(match[1])];
  if (!source) return `$steps[${match[1]}] does not exist`;
  if (source !== step && source.parallelGroup !== null && source.parallelGroup === step.parallelGroup) {
    return `$steps[${match[1]}] is in the same parallel group (${step.parallelGroup}), so its result is not there yet`;
  }
  return groupStart(steps, source) < groupStart(steps, step) ? null : `$steps[${match[1]}] does not run before this step`;
}

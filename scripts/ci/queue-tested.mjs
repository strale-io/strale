// Did the merge queue already pass this exact commit?
//
// The queue tests the commit it will put on main, then moves main to it, so
// the push to main carries a commit that ci.yml has just tested in full.
// `classify` asks this script and skips the repeat. The answer is "false"
// unless the proof is complete: a push event, and a successful merge_group run
// of ci.yml on the same sha. Any error or doubt runs everything again.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function testedInQueue({ event, sha, runs }) {
  return event === 'push' && /^[0-9a-f]{40}$/.test(sha ?? '') && (runs ?? []).some((run) =>
    run.event === 'merge_group' && run.head_sha === sha &&
    run.path?.split('@')[0] === '.github/workflows/ci.yml' &&
    run.status === 'completed' && run.conclusion === 'success');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: event, GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GITHUB_OUTPUT: output } = process.env;
  let tested = false;
  if (event === 'push') {
    try {
      const body = execFileSync('gh', ['api', `repos/${repo}/actions/workflows/ci.yml/runs?event=merge_group&head_sha=${sha}`],
        { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
      tested = testedInQueue({ event, sha, runs: JSON.parse(body).workflow_runs });
    } catch (error) {
      console.log(`::warning::Could not read the merge queue's run, so everything runs again: ${error.message.split('\n')[0]}`);
    }
  }
  console.log(`tested_in_queue=${tested}`);
  appendFileSync(output, `tested_in_queue=${tested}\n`);
}

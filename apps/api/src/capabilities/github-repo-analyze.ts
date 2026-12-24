import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { MAX_REPO_FILE_BYTES, readErrorTextTruncated, readJsonWithLimit, readTextTruncated } from "../lib/resource-limits.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";

// F-0-006 Bucket D: user input is an owner/repo pair; requests go to
// hardcoded api.github.com and raw.githubusercontent.com (package files only). The user
// value is embedded in the path, never the hostname.
//
// Every request answers one of three ways: the data, "there is none" (a 404,
// an empty repository's 409, a 204 with no contributors), or no answer (rate
// limit, 5xx, timeout, network error, a body that does not parse). No answer
// fails the call unbilled: before 2026-11-11 each one read as null, so a
// rate-limited GitHub produced "No README", no commits and an "abandoned"
// verdict on a live project (2026-11-06 swallowed-upstream-failures audit,
// row 21).

const GITHUB_API = "GitHub API";
const GITHUB_RAW = "GitHub raw file host";
const GITHUB_README = "GitHub README API endpoint";
/** Named in unavailable_sources when GitHub will not list the contributors. */
const CONTRIBUTORS = "GitHub contributors list";

registerCapability("github-repo-analyze", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? (input.repo as string) ?? (input.task as string) ?? "").trim();
  if (!url) throw new Error("'url' is required. Provide a GitHub repo URL (e.g. https://github.com/owner/repo).");
  // "true" is what a bundle step's input map can send.
  const includeFiles = input.include_files === true || input.include_files === "true";

  // Extract owner/repo from a URL, or from owner/name alone.
  const match = url.match(/github\.com\/([^/]+)\/([^/\s#?]+)/) ?? url.match(OWNER_AND_NAME);
  if (!match) throw new Error("Invalid GitHub URL. Expected format: https://github.com/owner/repo");
  const owner = match[1];
  const repo = match[2].replace(/\.git$/, "");

  const apiBase = "https://api.github.com";
  const headers: Record<string, string> = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "Strale/1.0",
  };
  const raw = (file: string) => `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${file}`;

  // Fetch repo data in parallel. Settled, so the repo record is judged first
  // whatever order the others fail in.
  const settled = await Promise.allSettled([
    ghJson(`${apiBase}/repos/${owner}/${repo}`, headers),
    // 409: the repository is empty, so it has no commits.
    ghJson(`${apiBase}/repos/${owner}/${repo}/commits?per_page=10`, headers, [404, 409]),
    // GitHub declines to list contributors for a repository whose history is
    // too large (a 403 whose body says so); the rest of the answer stands
    // without them.
    ghJson(`${apiBase}/repos/${owner}/${repo}/contributors?per_page=20`, headers, [404], true),
    ghJson(`${apiBase}/repos/${owner}/${repo}/languages`, headers),
    // Unlike the old raw README.md URL, this preferred-README endpoint finds
    // alternate names and folders. It adds one request to the GitHub API rate limit.
    ghFetchReadme(`${apiBase}/repos/${owner}/${repo}/readme`, headers),
    ghFetchText(raw("package.json")),
  ]);
  const [repoData, commits, contributorsReply, languages, readme, packageJson] = settled.map((s) => {
    if (s.status === "fulfilled") return s.value;
    throw s.reason;
  }) as [unknown, unknown, unknown, unknown, RepoFile | null, RepoFile | null];

  if (!repoData) throw new Error(`Could not access repo ${owner}/${repo}. It may be private.`);
  if (typeof repoData !== "object" || Array.isArray(repoData)) throw unparseable(GITHUB_API, "repository record");
  if (commits !== null && !Array.isArray(commits)) throw unparseable(GITHUB_API, "commit list");
  if (contributorsReply !== null && contributorsReply !== UNLISTED && !Array.isArray(contributorsReply)) {
    throw unparseable(GITHUB_API, "contributor list");
  }
  if (languages !== null && (typeof languages !== "object" || Array.isArray(languages))) {
    throw unparseable(GITHUB_API, "language breakdown");
  }
  const contributorsListed = contributorsReply !== UNLISTED;

  // Also try requirements.txt if no package.json. A package.json that declares nothing
  // (tooling in a Python repository, say) leaves a dependency check nothing to read either.
  let requirementsTxt: RepoFile | null = null;
  const emptyPackageJson = includeFiles && declaresNoPackages(packageJson);
  if (!packageJson?.text || emptyPackageJson) {
    requirementsTxt = await ghFetchText(raw("requirements.txt"));
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const recentCommits = Array.isArray(commits)
    ? commits.slice(0, 10).map((c: Record<string, unknown>) => {
        const commit = c.commit as Record<string, unknown>;
        const author = commit.author as Record<string, unknown>;
        return { message: (commit.message as string)?.slice(0, 100), date: author?.date };
      })
    : [];

  const topContributors = !contributorsListed
    ? null
    : Array.isArray(contributorsReply)
      ? contributorsReply.slice(0, 10).map((c: Record<string, unknown>) => ({
          login: c.login, contributions: c.contributions,
        }))
      : [];

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 1500,
    prompt: `Analyze this GitHub repository. Return ONLY valid JSON.

Repo: ${owner}/${repo}
Stars: ${(repoData as Record<string, unknown>).stargazers_count}
Forks: ${(repoData as Record<string, unknown>).forks_count}
Open issues: ${(repoData as Record<string, unknown>).open_issues_count}
Description: ${(repoData as Record<string, unknown>).description ?? "none"}
License: ${((repoData as Record<string, unknown>).license as Record<string, unknown>)?.spdx_id ?? "none"}
Languages: ${JSON.stringify(languages).slice(0, 500)}
Created: ${(repoData as Record<string, unknown>).created_at}
Last push: ${(repoData as Record<string, unknown>).pushed_at}
Contributors: ${topContributors ? topContributors.length : "unknown (GitHub did not list them; do not guess the bus factor)"}

Recent commits:
${recentCommits.map((c) => `- ${c.message} (${c.date})`).join("\n")}

README excerpt:
${(readme?.text ?? "No README").slice(0, 3000)}

${packageJson?.text ? `package.json excerpt:\n${packageJson.text.slice(0, 1500)}` : ""}
${requirementsTxt?.text ? `requirements.txt:\n${requirementsTxt.text.slice(0, 1000)}` : ""}

Return JSON:
{
  "tech_stack": ["primary technologies"],
  "primary_language": "string",
  "documentation_quality": "excellent/good/fair/poor",
  "activity_level": "very-active/active/moderate/low/abandoned",
  "dependency_count": <number if detectable>,
  "bus_factor_estimate": <1-10 how many key contributors>,
  "maintenance_health_score": <1-100>,
  "purpose": "one sentence describing what this repo does",
  "strengths": ["positive aspects"],
  "concerns": ["potential issues"],
  "summary": "2-3 sentence assessment"
}`,
    truncationGuidance: "This repository produced more analysis content than fits in one call.",
    parseFailureError: () => new Error("Failed to analyze repository."),
  });
  output.repo = `${owner}/${repo}`;
  output.url = `https://github.com/${owner}/${repo}`;
  output.stars = (repoData as Record<string, unknown>).stargazers_count;
  output.forks = (repoData as Record<string, unknown>).forks_count;
  output.open_issues = (repoData as Record<string, unknown>).open_issues_count;
  output.license = ((repoData as Record<string, unknown>).license as Record<string, unknown>)?.spdx_id ?? null;
  output.languages = languages;
  output.top_contributors = topContributors;
  if (!contributorsListed) {
    // Without the contributor list there is nothing to estimate it from.
    output.bus_factor_estimate = null;
    output.unavailable_sources = [CONTRIBUTORS];
  }
  if (includeFiles) {
    // What the dependency, license and secret checks read. The license as a list, the form
    // license-compatibility-check takes: GitHub naming none says nothing about the terms,
    // which is SPDX's NOASSERTION.
    output.licenses = [output.license ?? "NOASSERTION"];
    // A cut dependency file would be audited as if it were whole, so it is not returned.
    // A cut README is still text worth reading; `files` says it is only the start.
    output.readme = textOf(readme);
    // Nor is one that declares nothing: there is nothing in it to audit.
    const emptyRequirements = declaresNoRequirements(requirementsTxt);
    output.package_json = packageJson?.cut || emptyPackageJson ? null : textOf(packageJson);
    output.requirements_txt = requirementsTxt?.cut || emptyRequirements ? null : textOf(requirementsTxt);
    output.files = {
      readme: fileState(readme, "truncated"),
      package_json: emptyPackageJson ? "no_dependencies" : fileState(packageJson, "too_large"),
      requirements_txt: packageJson?.text && !emptyPackageJson ? "not_checked"
        : emptyRequirements ? "no_dependencies" : fileState(requirementsTxt, "too_large"),
    };
  }

  return {
    output,
    provenance: { source: "github-api", fetched_at: new Date().toISOString() },
  };
});

/** owner/name: GitHub allows letters, digits and hyphens in an owner, and also dots and underscores in a name. */
const OWNER_AND_NAME = /^([A-Za-z0-9][A-Za-z0-9-]*)\/(?!\.{1,2}$)([A-Za-z0-9._-]+)$/;

/** A repository file. `cut` when it is longer than MAX_REPO_FILE_BYTES and `text` is only its start. */
interface RepoFile {
  text: string;
  cut: boolean;
}

/** The file's text, or null when it is missing or blank. */
function textOf(file: RepoFile | null): string | null {
  return file?.text.trim() ? file.text : null;
}

/** A package.json with no dependencies and no devDependencies. One that does not parse, or was cut, is left for the audit to refuse. */
function declaresNoPackages(file: RepoFile | null): boolean {
  if (!file) return false;
  try {
    const pkg = JSON.parse(file.text) as { dependencies?: object; devDependencies?: object } | null;
    return Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies }).length === 0;
  } catch {
    // degraded-ok: not JSON, so nothing is known about it; the text goes on as it is and dependency-audit says what is wrong with it.
    return false;
  }
}

/** A whole requirements.txt with no requirement of its own: blank lines, comments and options such as "-r other.txt". */
function declaresNoRequirements(file: RepoFile | null): boolean {
  if (!file || file.cut) return false;
  return file.text.split("\n").every((line) => /^\s*($|[#-])/.test(line));
}

/** What `files` says about one file: read, not there, or longer than we read. */
function fileState(file: RepoFile | null, whenCut: "truncated" | "too_large"): string {
  if (!file) return "not_found";
  return file.cut ? whenCut : "read";
}

/** Reads 4 bytes past the limit (one, and a byte order mark the decoder drops), so that a longer file shows. */
async function readRepoFile(res: Response): Promise<RepoFile> {
  const text = await readTextTruncated(res, MAX_REPO_FILE_BYTES + 4);
  return { text, cut: Buffer.byteLength(text) > MAX_REPO_FILE_BYTES };
}

/** Marks a contributor list GitHub declined to produce. */
const UNLISTED = Symbol("contributors-unlisted");

function unparseable(upstream: string, what: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(upstream, `the ${what} was not in the expected shape.`, { code: "unparseable", retryable: false });
}

/**
 * GitHub declined the request without a rate-limit header. The message says
 * "secondary rate limit or abuse detection" only when GitHub's body does
 * (PR #1015 delta review); otherwise it says only that GitHub declined.
 * Either way it is retryable. The status stays in `code` and out of the
 * message, because the breaker classifies by message and files any "403" as
 * auth_expired, which opens it at once for 30 minutes for every caller
 * (PR #1015 review).
 */
function ghDeclined(upstream: string, status: number, body: string): UpstreamUnavailableError {
  const detail = /rate limit|secondary rate|abuse/i.test(body)
    ? "declined the request (a secondary rate limit or abuse detection); retry shortly."
    : "declined the request; retry shortly.";
  return new UpstreamUnavailableError(upstream, detail, { code: `HTTP ${status}`, retryable: true });
}

/**
 * Send one GitHub request. A rate limit (429, or 403 with no requests left
 * or a Retry-After) and a 5xx throw a retryable UpstreamUnavailableError, as
 * do a timeout and a network error. Any other response is returned.
 */
async function ghRequest(url: string, upstream: string, headers?: Record<string, string>): Promise<Response> {
  let res: Response;
  try {
    // unguarded-fetch-ok: fixed api.github.com / raw.githubusercontent.com host; caller supplies only the repo path
    res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  } catch (err) {
    throw fetchUnavailable(upstream, err);
  }
  const rateLimited =
    res.status === 429 ||
    (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")));
  if (rateLimited) {
    await res.body?.cancel();
    // No status number in the message: see ghDeclined.
    throw new UpstreamUnavailableError(upstream, "rate limited; retry shortly.", {
      code: `HTTP ${res.status}`,
      retryable: true,
    });
  }
  return res;
}

/**
 * A GitHub API JSON answer, or null when GitHub says there is none (a status
 * in `absent`, or 204 No Content). With `tooLargeOk`, a 403 whose body says
 * the list is too large returns UNLISTED. Any other 403 throws ghDeclined;
 * any other non-OK status throws.
 */
async function ghJson(
  url: string,
  headers: Record<string, string>,
  absent: number[] = [404],
  tooLargeOk = false,
): Promise<unknown> {
  const res = await ghRequest(url, GITHUB_API, headers);
  if (absent.includes(res.status) || res.status === 204) {
    await res.body?.cancel();
    return null;
  }
  if (res.status === 403) {
    const body = await readErrorTextTruncated(res);
    if (tooLargeOk && /too large/i.test(body)) return UNLISTED;
    throw ghDeclined(GITHUB_API, 403, body);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw httpUnavailable(GITHUB_API, res.status);
  }
  try {
    // 4 MiB; past it the caller's repository is refused, not buffered.
    return await readJsonWithLimit(res, undefined, "url", "a repository whose GitHub API record is");
  } catch (err) {
    throw fetchUnavailable(GITHUB_API, err);
  }
}

/** A repository file, or null when the repository has no such file (404). */
async function ghFetchText(url: string): Promise<RepoFile | null> {
  const res = await ghRequest(url, GITHUB_RAW);
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (res.status === 403) {
    throw ghDeclined(GITHUB_RAW, 403, await readErrorTextTruncated(res));
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw httpUnavailable(GITHUB_RAW, res.status);
  }
  try {
    // A prefix: only the first 3,000 characters reach the model. The file is the repository owner's.
    return await readRepoFile(res);
  } catch (err) {
    throw fetchUnavailable(GITHUB_RAW, err);
  }
}

/** The repository's preferred README from GitHub's API, returned as raw text. */
async function ghFetchReadme(url: string, headers: Record<string, string>): Promise<RepoFile | null> {
  const res = await ghRequest(url, GITHUB_README, { ...headers, Accept: "application/vnd.github.raw" });
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (res.status === 403) {
    throw ghDeclined(GITHUB_README, 403, await readErrorTextTruncated(res));
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw httpUnavailable(GITHUB_README, res.status);
  }
  try {
    return await readRepoFile(res);
  } catch (err) {
    throw fetchUnavailable(GITHUB_README, err);
  }
}

import "../../../apps/api/src/capabilities/tech-stack-detect.js";
import type { TechMatch } from "../../../apps/api/src/capabilities/lib/tech-detect.js";
import { runCapability } from "../../core/swaps/capability-registry.js";
import { defineTool } from "../../core/tool.js";

interface Detected {
  url: string;
  technologies: TechMatch[];
  by_category: Record<string, string[]>;
  dns: { status: string };
}

export default defineTool({
  name: "tech-stack-detector",
  maxAddresses: 1_000,
  concurrency: 10,
  addressTimeoutMs: 45_000,
  options: () => null,
  async check(url) {
    const found = (await runCapability("tech-stack-detect", { url })) as unknown as Detected;
    return {
      final_url: found.url,
      technology_count: found.technologies.length,
      technology_names: found.technologies.map(({ name }) => name).join(", "),
      technologies: found.technologies.map(({ name, category, version, confidence, evidence }) => ({ name, category, version, confidence, evidence })),
      by_category: found.by_category,
      // "partial" or "unavailable": what only DNS shows, such as the email provider, may be missing.
      dns_status: found.dns.status,
    };
  },
});

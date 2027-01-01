import "../../../apps/api/src/capabilities/page-speed-test.js";
import { setCostDeadline, withCallCost } from "../../../apps/api/src/lib/call-cost.js";
import { Failure } from "../../core/failures.js";
import { runCapability } from "../../core/swaps/capability-registry.js";
import { defineTool, oneOf } from "../../core/tool.js";

/** The most the shared check takes for one page. */
const MEASURE_MS = 60_000;

interface Report {
  final_url: string;
  strategy: string;
  performance_score: number | null;
  grade: string | null;
  metrics: { lcp_ms: number | null; fcp_ms: number | null; cls_score: number | null; tbt_ms: number | null; ttfb_ms: number | null; speed_index: number | null };
  opportunities: Array<{ title: string; savings_ms: number; description: string }>;
  diagnostics: Array<{ title: string; description: string; displayValue: string | null }>;
  measurement: { tool: string; browser: string | null; device: string; warnings: string[] };
}

export default defineTool({
  name: "page-speed-audit",
  maxAddresses: 200,
  // Two pages at once would slow each other down and change the result.
  concurrency: 1,
  addressTimeoutMs: MEASURE_MS + 20_000,
  options: (input) => ({ device: oneOf(input, "device", ["mobile", "desktop"], "mobile") }),
  async check(url, { device }) {
    const report = (await withCallCost(() => {
      setCostDeadline(MEASURE_MS);
      return runCapability("page-speed-test", { url, strategy: device });
    }, 1)) as unknown as Report;
    if (report.performance_score === null) throw new Failure("page_not_measurable");
    const { metrics, measurement } = report;
    return {
      final_url: report.final_url,
      device: report.strategy,
      performance_score: report.performance_score,
      grade: report.grade,
      largest_contentful_paint_ms: metrics.lcp_ms,
      first_contentful_paint_ms: metrics.fcp_ms,
      cumulative_layout_shift: metrics.cls_score,
      total_blocking_time_ms: metrics.tbt_ms,
      speed_index_ms: metrics.speed_index,
      server_response_ms: metrics.ttfb_ms,
      opportunities: report.opportunities,
      diagnostics: report.diagnostics.map(({ title, description, displayValue }) => ({ title, description, value: displayValue })),
      measured_with: { tool: measurement.tool, browser: measurement.browser, simulated_device: measurement.device },
      warnings: measurement.warnings,
    };
  },
});

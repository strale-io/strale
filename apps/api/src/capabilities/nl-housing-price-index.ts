import { registerCapability, type CapabilityInput } from "./index.js";
import { readCbsRows } from "./lib/cbs-opendata.js";

/**
 * Dutch housing price index and average sale prices via CBS OpenData.
 * Returns national price index, average sale price, year-over-year trends.
 * Free, no API key required.
 */

registerCapability("nl-housing-price-index", async (input: CapabilityInput) => {
  const year = input.year ? Number(input.year) : null;
  const months = Math.min(Math.max(Number(input.months ?? 12), 1), 60);

  // Fetch housing price index from CBS dataset 85773NED
  // The table mixes months ("2024MM01") with quarters and years; only months belong in the series.
  const monthly = (await readCbsRows("85773NED", { timeoutMs: 15000 })).filter((r) =>
    String(r.Perioden).includes("MM"),
  );
  const rows = year ? monthly.filter((r) => String(r.Perioden).startsWith(String(year))).slice(0, months) : monthly.slice(0, months);

  if (rows.length === 0) {
    throw new Error(year ? `No data found for year ${year}.` : "No housing price data returned from CBS.");
  }

  // Parse period: "2024MM01" → { year: 2024, month: 1 }
  const parsePeriod = (p: unknown): { year: number; month: number; label: string } => {
    const s = String(p);
    const y = parseInt(s.slice(0, 4), 10);
    const m = parseInt(s.slice(6, 8), 10);
    return { year: y, month: m, label: `${y}-${String(m).padStart(2, "0")}` };
  };

  const latest = rows[0];
  const latestPeriod = parsePeriod(latest.Perioden);

  const timeSeries = rows.map((r) => {
    const period = parsePeriod(r.Perioden);
    return {
      period: period.label,
      price_index: r.PrijsindexVerkoopprijzen_1 != null ? Number(r.PrijsindexVerkoopprijzen_1) : null,
      month_over_month_pct: r.OntwikkelingTOVVoorgaandePeriode_2 != null ? Number(r.OntwikkelingTOVVoorgaandePeriode_2) : null,
      year_over_year_pct: r.OntwikkelingTOVEenJaarEerder_3 != null ? Number(r.OntwikkelingTOVEenJaarEerder_3) : null,
      homes_sold: r.VerkochteWoningen_4 != null ? Number(r.VerkochteWoningen_4) : null,
      average_sale_price_eur: r.GemiddeldeVerkoopprijs_7 != null ? Number(r.GemiddeldeVerkoopprijs_7) : null,
    };
  });

  const latestSeries = timeSeries[0];

  return {
    output: {
      latest_period: latestPeriod.label,
      price_index: latestSeries.price_index,
      price_index_base: "2020 = 100",
      year_over_year_pct: latestSeries.year_over_year_pct,
      month_over_month_pct: latestSeries.month_over_month_pct,
      homes_sold: latestSeries.homes_sold,
      average_sale_price_eur: latestSeries.average_sale_price_eur,
      currency: "EUR",
      data_points: timeSeries.length,
      time_series: timeSeries,
      note: "National-level statistics for the Netherlands. Source: CBS / Kadaster.",
    },
    provenance: { source: "opendata.cbs.nl/85773NED", fetched_at: new Date().toISOString() },
  };
});

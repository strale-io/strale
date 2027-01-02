import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./gleif-l2-ubo-lookup.js";

const exec = getDirectExecutor("gleif-l2-ubo-lookup")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/vnd.api+json" },
  });

const LEI = "5493001KJTIIGC8Y1R12";
const PARENT_LEI = "54930099999999999999";

const ENTITY_PAYLOAD = {
  data: {
    attributes: {
      lei: LEI,
      entity: { legalName: { name: "SUBSIDIARY AB" }, jurisdiction: "SE" },
    },
  },
};

const PARENT_PAYLOAD = {
  data: {
    type: "lei-records",
    attributes: {
      lei: PARENT_LEI,
      entity: {
        legalName: { name: "ULTIMATE GROUP AB" },
        jurisdiction: "SE",
        legalAddress: { country: "SE" },
      },
    },
  },
};

describe("gleif-l2-ubo-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'lei' or 'company_name' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns direct and ultimate parents and marks ownership chain complete", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      if (String(url).endsWith(`/lei-records/${LEI}/direct-parent`)) return ok(PARENT_PAYLOAD);
      if (String(url).endsWith(`/lei-records/${LEI}/ultimate-parent`)) return ok(PARENT_PAYLOAD);
      return new Response("Not Found", { status: 404 });
    });

    const { output, provenance } = await exec({ lei: LEI });

    expect(output.input_lei).toBe(LEI);
    expect(output.has_direct_parent).toBe(true);
    expect(output.has_ultimate_parent).toBe(true);
    expect(output.ownership_chain_complete).toBe(true);
    expect(output.is_top_of_tree).toBe(false);
    expect(output.direct_parent).toEqual({
      lei: PARENT_LEI,
      legal_name: "ULTIMATE GROUP AB",
      jurisdiction: "SE",
      country: "SE",
    });
    expect(provenance.source).toBe("gleif.org");
  });

  it("disambiguates 404 parent via reporting-exception endpoint and sets is_top_of_tree", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      if (String(url).endsWith("-parent-reporting-exception")) {
        return ok({
          data: {
            type: "reporting-exceptions",
            attributes: { category: "DIRECT_ACCOUNTING_CONSOLIDATION_PARENT", reason: "NATURAL_PERSONS", reference: null },
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const { output } = await exec({ lei: LEI });

    expect(output.has_direct_parent).toBe(false);
    expect(output.has_ultimate_parent).toBe(false);
    expect(output.is_top_of_tree).toBe(true);
    expect(output.ownership_chain_complete).toBe(false);
    expect((output.direct_parent_exception as Record<string, unknown>).reason).toBe("NATURAL_PERSONS");
  });

  it("surfaces GLEIF upstream errors cleanly", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ lei: LEI })).rejects.toThrow(/GLEIF API returned HTTP 503/);

    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      return new Response("Internal Error", { status: 500 });
    });
    await expect(exec({ lei: LEI })).rejects.toThrow(/GLEIF L2 parent endpoint returned HTTP 500/);
  });
});

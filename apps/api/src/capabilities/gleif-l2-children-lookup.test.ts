import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./gleif-l2-children-lookup.js";

const exec = getDirectExecutor("gleif-l2-children-lookup")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/vnd.api+json" },
  });

const LEI = "5493001KJTIIGC8Y1R12";

const ENTITY_PAYLOAD = {
  data: {
    attributes: {
      lei: LEI,
      entity: { legalName: { name: "PARENT HOLDING AB" }, jurisdiction: "SE" },
    },
  },
};

describe("gleif-l2-children-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input and invalid level before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'lei' or 'company_name' is required/);
    await expect(exec({ lei: LEI, level: "indirect" })).rejects.toThrow(/Invalid level: "indirect"/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches entity record and direct children by LEI and maps holding flags", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      if (String(url).includes(`/lei-records/${LEI}/direct-children`)) {
        return ok({
          meta: { pagination: { total: 3 } },
          data: [
            {
              attributes: {
                lei: "54930000000000000001",
                entity: {
                  legalName: { name: "SUB ONE AB" },
                  jurisdiction: "SE",
                  legalAddress: { country: "SE" },
                },
              },
            },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const { output, provenance } = await exec({ lei: LEI.toLowerCase(), limit: 1 });

    expect(output.input_lei).toBe(LEI);
    expect(output.legal_name).toBe("PARENT HOLDING AB");
    expect(output.level).toBe("direct");
    expect(output.total_children).toBe(3);
    expect(output.has_children).toBe(true);
    expect(output.is_holding_entity).toBe(true);
    expect(output.paginated).toBe(true);
    expect(output.children).toEqual([
      { lei: "54930000000000000001", legal_name: "SUB ONE AB", jurisdiction: "SE", country: "SE" },
    ]);
    expect(provenance.source).toBe("gleif.org");
  });

  it("treats 404 on children endpoint as zero children and resolves company_name via search", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("filter[entity.legalName]")) {
        return ok({
          data: [{ attributes: { lei: LEI, entity: { status: "ACTIVE" } } }],
        });
      }
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      return new Response("Not Found", { status: 404 });
    });

    const { output } = await exec({ company_name: "PARENT HOLDING AB", jurisdiction: "SE", level: "ultimate" });

    expect(output.has_children).toBe(false);
    expect(output.total_children).toBe(0);
    expect(output.children).toEqual([]);
  });

  it("surfaces GLEIF upstream errors cleanly", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ lei: LEI })).rejects.toThrow(/GLEIF API returned HTTP 503/);

    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith(`/lei-records/${LEI}`)) return ok(ENTITY_PAYLOAD);
      return new Response("Bad Gateway", { status: 502 });
    });
    await expect(exec({ lei: LEI })).rejects.toThrow(/GLEIF L2 children endpoint returned HTTP 502/);
  });
});

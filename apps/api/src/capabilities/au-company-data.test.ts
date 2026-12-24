import { describe, expect, it } from "vitest";
import { parseAbrResponse } from "./au-company-data.js";

const response = (name: string) =>
  `<response><businessEntity200506><ABN><identifierValue>51824753556</identifierValue></ABN>` +
  `<entityStatus><entityStatusCode>Active</entityStatusCode></entityStatus>${name}</businessEntity200506></response>`;

describe("au-company-data: the name", () => {
  it("is null when the register gives none, not a word that reads as a name", () => {
    expect(parseAbrResponse(response(""))).toMatchObject({ company_name: null, abn: "51824753556" });
  });

  it("is the register's own name otherwise", () => {
    expect(parseAbrResponse(response("<mainName><organisationName>EXAMPLE TRADING PTY LTD</organisationName></mainName>")).company_name).toBe("EXAMPLE TRADING PTY LTD");
  });
});

import { beforeAll, describe, expect, it } from "vitest";

// Contract: the 202 body documented for POST /v1/do is the body dispatch sends.
// Before this test the spec described a flat object with status "pending" while
// dispatch sent { result: { status: "executing", ... }, meta: { audit } }.
beforeAll(() => {
  process.env.AUDIT_HMAC_SECRET ??= "x".repeat(40);
});

type Schema = {
  $ref?: string;
  type?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
};

function check(schema: Schema, value: unknown, path: string, spec: any, problems: string[]) {
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()!;
    return check(spec.components.schemas[name], value, path, spec, problems);
  }
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null) return void problems.push(`${path}: not an object`);
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (!(k in obj)) problems.push(`${path}.${k}: documented as required but not sent`);
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (!sub) problems.push(`${path}.${k}: sent but not documented`);
      else check(sub, v, `${path}.${k}`, spec, problems);
    }
    return;
  }
  if (schema.type === "integer" && !Number.isInteger(value)) problems.push(`${path}: not an integer`);
  if (schema.type === "string" && typeof value !== "string") problems.push(`${path}: not a string`);
  if (schema.type === "boolean" && typeof value !== "boolean") problems.push(`${path}: not a boolean`);
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: ${String(value)} not in ${JSON.stringify(schema.enum)}`);
}

describe("POST /v1/do 202 contract", () => {
  it.each([false, true])("documented schema matches the sent body (callback=%s)", async (hasCallback) => {
    const { openApiSpec } = await import("./openapi.js");
    const { buildAsyncAcceptedBody } = await import("./lib/do/dispatch.js");
    const body = buildAsyncAcceptedBody({
      transactionId: "11111111-1111-4111-8111-111111111111",
      capabilitySlug: "example-capability",
      priceCents: 20,
      balanceAfter: 480,
      hasCallback,
    });
    const op = (openApiSpec.paths as any)["/v1/do"].post;
    const schema = op.responses["202"].content["application/json"].schema as Schema;
    const problems: string[] = [];
    check(schema, body, "body", openApiSpec, problems);
    expect(problems).toEqual([]);
    // the places an SDK generator reads
    expect(body.result.poll_url).toBe("/v1/transactions/11111111-1111-4111-8111-111111111111");
    expect(body.meta.audit.status).toBe("pending");
  });

  it("the check itself catches the old flat spec shape", async () => {
    const { buildAsyncAcceptedBody } = await import("./lib/do/dispatch.js");
    const { openApiSpec } = await import("./openapi.js");
    const body = buildAsyncAcceptedBody({ transactionId: "t", capabilitySlug: "s", priceCents: 1, balanceAfter: 1, hasCallback: false });
    const oldSchema: Schema = {
      type: "object",
      properties: { transaction_id: { type: "string" }, status: { type: "string", enum: ["pending"] }, capability_used: { type: "string" }, price_cents: { type: "integer" }, poll_url: { type: "string" } },
    };
    const problems: string[] = [];
    check(oldSchema, body, "body", openApiSpec, problems);
    expect(problems.length).toBeGreaterThan(0);
  });
});

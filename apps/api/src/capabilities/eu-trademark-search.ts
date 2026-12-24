import { registerCapability, type CapabilityInput } from "./index.js";
import { euipoEnvironment, sandboxIsNotTheRegister } from "./lib/euipo-client.js";
import { readSearch, searchEuTrademarks } from "./lib/eu-trademark.js";

/**
 * EU trade marks from EUIPO's official Trademark search API (DQ-42). Off sale:
 * it is on the DEACTIVATED list in auto-register.ts.
 *
 * EUIPO's sandbox holds sample records, so a call that comes through the tool is
 * refused unbilled while EUIPO_ENVIRONMENT is not production. The sandbox is tried
 * with the "EUIPO sandbox trial" workflow (.github/scripts/euipo-sandbox-trial.mjs).
 */
registerCapability("eu-trademark-search", async (input: CapabilityInput) => {
  readSearch(input);
  if (euipoEnvironment() === "sandbox") throw sandboxIsNotTheRegister();
  return searchEuTrademarks(input);
});

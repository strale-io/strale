import { registerCapability, type CapabilityInput } from "./index.js";
import { readPhoneNumber } from "./lib/phone-number.js";

registerCapability("phone-type-detect", async (input: CapabilityInput) => {
  const phoneNumber = ((input.phone_number as string) ?? (input.phone as string) ?? (input.task as string) ?? "").trim();
  if (!phoneNumber) {
    throw new Error("'phone_number' is required.");
  }

  const phone = readPhoneNumber(phoneNumber, input.country_code, "phone_number", "country_code");

  // No type means the numbering plan does not say, so "not a mobile" would be a
  // guess: every flag is null then.
  const phoneType = phone.getType() ?? "unknown";
  const known = phoneType !== "unknown";
  const isMobile = phoneType === "MOBILE" || phoneType === "FIXED_LINE_OR_MOBILE";
  const isLandline = phoneType === "FIXED_LINE" || phoneType === "FIXED_LINE_OR_MOBILE";
  const isVoip = phoneType === "VOIP";
  const isTollFree = phoneType === "TOLL_FREE";
  const isPremium = phoneType === "PREMIUM_RATE";

  return {
    output: {
      input: phoneNumber,
      phone_type: phoneType.toLowerCase().replace(/_/g, "_"),
      is_mobile: known ? isMobile : null,
      is_landline: known ? isLandline : null,
      is_voip: known ? isVoip : null,
      sms_capable: known ? isMobile || isVoip : null,
      is_toll_free: known ? isTollFree : null,
      is_premium: known ? isPremium : null,
      country_code: phone.country ?? null,
    },
    provenance: { source: "libphonenumber-js", fetched_at: new Date().toISOString() },
  };
});

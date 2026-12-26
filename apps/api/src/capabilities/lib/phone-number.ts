import { isSupportedCountry, parsePhoneNumberFromString, type CountryCode, type PhoneNumber } from "libphonenumber-js/max";
import { inputRefusal } from "../../lib/capability-refusal.js";

/**
 * The number the caller sent, for all phone tools. Text that cannot be read as
 * a number is refused, unbilled: a real number without its country looks the
 * same as nonsense, so "not valid" would be a guess. A number that was read
 * can still be not valid; that is an answer.
 */
export function readPhoneNumber(text: string, country: unknown, numberField: string, countryField: string): PhoneNumber {
  const hint = ((country as string) ?? "").toUpperCase().trim() || undefined;
  const phone = parsePhoneNumberFromString(text, hint as CountryCode | undefined);
  if (phone) return phone;
  if (hint && !isSupportedCountry(hint)) {
    throw inputRefusal(
      `'${countryField}' must be a two-letter country code.`,
      countryField,
      `Send '${countryField}' as a two-letter code, for example GB, not UK, or send '${numberField}' with its country calling code, such as +46701234567.`,
    );
  }
  throw inputRefusal(
    `'${numberField}' must be a phone number that can be read.`,
    numberField,
    `Send '${numberField}' with its country calling code, such as +46701234567, or add '${countryField}' as a two-letter code such as SE.`,
  );
}

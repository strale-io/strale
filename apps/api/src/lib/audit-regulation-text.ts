/**
 * P-035: the regulatory statements an audit record makes, in one place so the
 * capability, failure and x402 builders cannot drift apart again. Each one
 * describes what the record holds. None of them says the customer complies
 * with an article: that depends on the customer's own system and process.
 */
export const AUDIT_REGULATION_TEXT = {
  x402_ai_act_article_12:
    "This call is logged with its time, data source, latency, input hash and x402 payment details",
  ai_act_article_12:
    "This call is logged with its start and completion time, data source, latency and input hash",
  ai_act_article_12_failure:
    "This failed call is logged with its start and failure time, data source, latency, input hash and error",
  ai_act_article_13:
    "The transparency_marker field records whether this call used AI or ran algorithmically",
  ai_act_article_50:
    "AI involvement in this output is labelled in the transparency_marker field",
  gdpr_article_30:
    "Records this call's data source, data classification and processing jurisdiction",
  gdpr_article_30_failure:
    "Records this failed call's data source, data classification and processing jurisdiction",
} as const;

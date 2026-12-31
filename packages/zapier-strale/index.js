const zapier = require("zapier-platform-core");
const { version } = require("./package.json");
const { jobs, JobInputError } = require("./lib/jobs");
const { request, PaidRun } = require("./lib/client");

// Added to every action here, not in lib/jobs.js: it is not an input of a check.
const idempotencyKeyField = {
  key: "idempotency_key",
  label: "Idempotency Key",
  type: "string",
  required: false,
  helpText:
    "Leave this empty. Fill it in only to repeat a run that ended without a result: paste the Idempotency Key from its error message and keep the other fields the same. A check that was already paid for is then not charged again. A key works for 90 days, or until you delete the transaction. Empty this field again afterwards.",
};

const creates = Object.fromEntries(
  Object.entries(jobs).map(([key, job]) => [
    key,
    zapier.defineCreate({
      key,
      noun: "Result",
      display: {
        label: job.title,
        description: job.description,
        hidden: job.hidden,
      },
      operation: {
        inputFields: [
          ...job.inputFields.map((field, index) =>
            index === 0
              ? {
                  ...field,
                  helpText: [
                    field.helpText,
                    "Replaying a Zap repeats its checks and charges, unless you fill in the Idempotency Key of the earlier run.",
                  ].filter(Boolean).join(" "),
                }
              : field
          ),
          idempotencyKeyField,
        ],
        outputFields: job.outputFields,
        sample: job.sample,
        perform: async (z, bundle) => {
          // One deadline for the entire action, including both screening calls.
          // Leaves headroom beneath Zapier's 30-second operation limit.
          const run = new PaidRun(z, bundle, Date.now() + 25000);
          try {
            return await job.run(bundle.inputData, (slug, inputs) =>
              run.check(slug, inputs)
            );
          } catch (err) {
            if (err instanceof JobInputError)
              throw new z.errors.HaltedError(err.message);
            throw err;
          }
        },
      },
    }),
  ])
);

module.exports = zapier.defineApp({
  version,
  platformVersion: zapier.version,
  authentication: {
    type: "custom",
    fields: [
      {
        key: "api_key",
        label: "Strale API key",
        type: "password",
        required: true,
        helpText: "Use your Strale API key. Calls use your prepaid wallet.",
      },
    ],
    test: (z, bundle) => request(z, bundle, "/v1/wallet/balance"),
  },
  flags: { throwForThrottlingEarly: false },
  creates,
});

Intent: fix eight capabilities that could give a wrong or falsely clean answer (cve-lookup, insolvency-check, fr-bodacc-lookup, license-compatibility-check, data-protection-authority-lookup, work-permit-requirements, eu-ai-act-classify, bank-bic-lookup manifest) plus licence data fixes and a DPA contact refresh.

- Regression tests: apps/api/src/capabilities/capability-answers-a1.test.ts (14 fail on origin/main code, 17 pass now).
- DPA: addresses/emails/phones updated only where seen on the EDPB members page; complaint_url set null where the page 404'd on 2026-12-21. IE email and phone left unchanged (EDPB lists neither). config/reference-data.yaml as_of NOT bumped: only part of the directory was re-checked.
- Not done: Annex I classification (honest limitation added instead).

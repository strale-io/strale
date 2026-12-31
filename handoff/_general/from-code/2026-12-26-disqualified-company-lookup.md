Intent: a disqualified company is no longer answered "no disqualification record".

# UK disqualified director check looks up companies at their own address

The register keeps people and companies at two addresses. Every lookup asked
the person address, and its "not found" became `found: false`. A company's
`officer_id` from search now starts with `corporate/`, and a bare id is called
not found only after both addresses said so.

Not checked against the live register.

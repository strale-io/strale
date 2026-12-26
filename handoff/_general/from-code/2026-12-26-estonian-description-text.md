# Estonian company lookup: public description follows the import fix

The founder saw the old and new wording on 25 December and approved it on 26 December.

Five texts in `manifests/estonian-company-data.yaml` change, nothing else:

- the officers' limitation says the data comes from a daily file, can lag by a day or two, and longer if our import fails;
- the officer list says that only representing roles are listed and that the register's rules on acting alone or jointly are not returned;
- the count and reason fields say where the import date and the cause of an empty list are found.

After the review, one clause was added to the limitation: the reason can also say that the officer lookup failed.

Merge only after PR 1385 is live and its first import has completed: the texts describe its behaviour, and
a deploy would interrupt a running import. The API applies manifest text at boot. After the deploy, check that
`GET /v1/capabilities/estonian-company-data` shows "Officer details come from a daily file".

Still open after the first completed import in production: remove `ingest-ee-directors` from
`scripts/production-watch/known-failures.json`, and correct the notes in
`apps/api/coverage-matrix/estonian-company-data__ee__company-registry.yaml`.

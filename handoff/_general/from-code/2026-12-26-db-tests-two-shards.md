# The database tests run on two machines

The integration suites run one file at a time, because they share a database, so
the only way to speed them up is a second database. `db-tests` is now two
shards, each with its own Postgres. `integration-db` keeps its name, because
branch protection requires it, but does no work: it passes only when both
shards passed, or when the change is documentation only.

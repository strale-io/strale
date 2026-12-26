# The real-schema test database is loaded from a snapshot

`realSchemaDb()` ran about 1.3 s of schema statements for every test. It now
builds the empty database once per process and loads a copy of its data
directory for each call (about 0.3 s). Fourteen test files use it: 262 s of
work became 121 s. Each call still returns a separate, empty database. A database made inside
a test is closed when that test ends, because an unclosed copy keeps about
200 MB; one made in `beforeAll` must be closed by its file.

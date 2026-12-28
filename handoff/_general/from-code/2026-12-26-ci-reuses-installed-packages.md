# CI reuses the installed packages

`gates`, `api-tests`, `integration-db` and `image-boot-smoke` each ran `npm ci`
(40 to 68 s). They now restore the folders `npm ci` produced, keyed on the
lockfile, every workspace manifest and the exact Node version, and run `npm ci`
when there is no exact match. `image-boot-smoke` saves them, right after
installing, because it is the job that always runs on main and pull requests can
only reuse caches saved there. So the first run after a dependency or Node
change is as slow as before. `image-boot-smoke` also no longer removes the
Docker builder at the end; the machine is thrown away anyway.

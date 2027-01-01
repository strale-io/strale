Intent: `ssl-check` answers about the host the caller named. It used to drop `www.`, so a question about www.example.com got the certificate of example.com.

- `apps/api/src/capabilities/ssl-check.ts` keeps `www.`; `domain` in the answer is the host that was checked. The address checks are the same.
- What changes: only calls with `www.` in front, in the tool and in the bundles that pass it a domain or URL. They get that host's certificate.
- If the `www.` host does not exist or has no certificate, a call to the tool alone fails and is not charged, where it used to answer about the bare domain. In a bundle only this step fails: when other steps answer, the bundle has status `partial` and is charged at its full price.
- A monitor on a `www.` address may report one change after the deploy, because it now reads another certificate. If that host cannot be reached, the monitor records a failed run each time. It sends no alert and does not pause.
- Older and not changed here: a dot at the end of the host (`example.com.`) is kept, in the connection and in `domain`.
- `ssl-certificate-chain`, its fallback, already worked this way.

Intent: `ssl-check` answers about the host the caller named. It used to drop `www.`, so a question about www.example.com got the certificate of example.com.

- `apps/api/src/capabilities/ssl-check.ts` keeps `www.`; `domain` in the answer is the host that was checked. The address checks are the same.
- What changes: only calls with `www.` in front, in the tool and in the bundles that pass it a domain or URL. They get that host's certificate. If that host does not exist or has no certificate, the call fails and is not charged, where it used to answer about the bare domain.
- A monitor on a www address may report one change after the deploy, because it now reads another certificate.
- `ssl-certificate-chain`, its fallback, already worked this way.

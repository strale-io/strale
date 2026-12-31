import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { requireHost, socketHost, splitPort, toTypedHost } from "../lib/target-input.js";
import { validateHost } from "../lib/url-validator.js";
import { connectTlsVetted, portInput } from "../lib/vetted-connect.js";

registerCapability("ssl-certificate-chain", async (input: CapabilityInput) => {
  const raw = ((input.host as string) ?? (input.domain as string) ?? (input.url as string) ?? (input.task as string) ?? "").trim();
  if (!raw) throw new Error("'host' (hostname or domain) is required.");

  // `www.` stays: that host can have a certificate of its own.
  const { host: typedHost, port: typedPort } = splitPort(requireHost(toTypedHost(raw), "host", raw));
  if (typedPort && (Number(typedPort) < 1 || Number(typedPort) > 65535)) {
    throw inputRefusal("The port in 'host' must be from 1 to 65535.", "host", "Send 'host' with a port from 1 to 65535, such as example.com:443, or without one.");
  }
  // The certificate of one port is no answer for another, so a typed port is
  // the one that is checked, and two different ones are a question for the caller.
  const givenPort = input.port === undefined || input.port === null ? null : portInput(input.port, "port");
  if (givenPort !== null && typedPort && Number(typedPort) !== givenPort) {
    throw inputRefusal("'port' must be the same as the port in 'host'.", "port", "Send 'host' without a port, or leave out 'port'.");
  }
  const port = givenPort ?? (typedPort ? Number(typedPort) : 443);
  await validateHost(typedHost);
  const host = socketHost(typedHost);

  return new Promise((resolve, reject) => {
    // The socket exists before the timer is armed: if connect threw
    // synchronously, a timer armed first would hit `socket` in its temporal
    // dead zone 10 s later, outside any promise, and crash the process.
    // CR-11: connect only to an address checked at connect time; SNI stays `host`.
    const socket = connectTlsVetted({ host, port, servername: host, rejectUnauthorized: false }, () => {
      clearTimeout(timeout);

      const cert = socket.getPeerCertificate(true);
      const authorized = socket.authorized;
      const protocol = socket.getProtocol();
      const cipher = socket.getCipher();

      // Build certificate chain
      const chain: any[] = [];
      let current: any = cert;
      const seen = new Set<string>();

      while (current && !seen.has(current.fingerprint256)) {
        seen.add(current.fingerprint256);
        chain.push({
          subject: current.subject ? formatDN(current.subject) : null,
          issuer: current.issuer ? formatDN(current.issuer) : null,
          valid_from: current.valid_from,
          valid_to: current.valid_to,
          serial_number: current.serialNumber,
          fingerprint_sha256: current.fingerprint256,
          bits: current.bits,
          subject_alt_names: current.subjectaltname?.split(", ") ?? [],
        });
        current = current.issuerCertificate;
        if (current === cert) break; // Self-signed loop
      }

      const leafCert = chain[0];
      const now = new Date();
      const validTo = leafCert ? new Date(leafCert.valid_to) : null;
      const validFrom = leafCert ? new Date(leafCert.valid_from) : null;
      const daysUntilExpiry = validTo ? Math.floor((validTo.getTime() - now.getTime()) / 86400000) : null;

      // Issues detection
      const issues: string[] = [];
      if (!authorized) issues.push("Certificate not trusted by system CA store");
      if (daysUntilExpiry !== null && daysUntilExpiry < 0) issues.push("Certificate has expired");
      else if (daysUntilExpiry !== null && daysUntilExpiry < 30) issues.push(`Certificate expires in ${daysUntilExpiry} days`);
      if (leafCert?.bits && leafCert.bits < 2048) issues.push(`Weak key size: ${leafCert.bits} bits`);
      if (protocol === "TLSv1" || protocol === "TLSv1.1") issues.push(`Outdated TLS version: ${protocol}`);

      socket.destroy();

      resolve({
        output: {
          host,
          port,
          tls_version: protocol,
          cipher_suite: cipher?.name ?? null,
          authorized,
          chain_length: chain.length,
          certificate_chain: chain,
          leaf_certificate: {
            common_name: cert.subject?.CN ?? null,
            organization: cert.subject?.O ?? null,
            valid_from: validFrom?.toISOString() ?? null,
            valid_to: validTo?.toISOString() ?? null,
            days_until_expiry: daysUntilExpiry,
            is_expired: daysUntilExpiry !== null && daysUntilExpiry < 0,
            san_count: leafCert?.subject_alt_names?.length ?? 0,
          },
          issues,
        },
        provenance: { source: "tls-connect", fetched_at: new Date().toISOString() },
      });
    });

    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error("TLS connection timed out after 10s."));
    }, 10000);

    socket.on("error", (err) => {
      clearTimeout(timeout);
      reject(new Error(`TLS connection failed: ${err.message}`));
    });
  });
});

function formatDN(obj: Record<string, string>): string {
  return Object.entries(obj).map(([k, v]) => `${k}=${v}`).join(", ");
}

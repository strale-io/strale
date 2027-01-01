import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type { TLSSocket } from "node:tls";
import { requireHost, socketHost, splitPort, toTypedHost } from "../lib/target-input.js";
import { validateHost } from "../lib/url-validator.js";
import { connectTlsVetted, portInput } from "../lib/vetted-connect.js";

registerCapability("ssl-check", async (input: CapabilityInput) => {
  const domain = ((input.domain as string) ?? (input.task as string) ?? "").trim();
  if (!domain) {
    throw inputRefusal("'domain' is required. Provide a domain name (e.g. example.com).", "domain", "Send 'domain' as a DNS hostname such as example.com.");
  }

  const typed = splitPort(requireHost(toTypedHost(domain), "domain", domain));
  // `www.` stays: that host can have a certificate of its own.
  const host = typed.host.toLowerCase();
  const port = input.port === undefined || input.port === null ? 443 : portInput(input.port, "port");
  // A certificate from one port is no answer for another.
  if (typed.port && Number(typed.port) !== port) {
    throw inputRefusal(
      `'domain' must name no port other than ${port}, the port this tool checks.`,
      "domain",
      "Send 'domain' without a port, or use ssl-certificate-chain, which checks the port typed after the hostname.",
    );
  }
  await validateHost(host);

  const certInfo = await getCertInfo(socketHost(host), port);

  return {
    output: certInfo,
    provenance: { source: "tls-handshake", fetched_at: new Date().toISOString() },
  };
});

function getCertInfo(host: string, port: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    // The socket exists before the timer is armed: if connect threw
    // synchronously, a timer armed first would hit `socket` in its temporal
    // dead zone 10 s later, outside any promise, and crash the process.
    // CR-11: connect only to an address checked at connect time; SNI stays `host`.
    const socket: TLSSocket = connectTlsVetted(
      { host, port, servername: host, rejectUnauthorized: false },
      () => {
        clearTimeout(timeout);

        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        const protocol = socket.getProtocol();
        const cipher = socket.getCipher();

        if (!cert || !cert.subject) {
          socket.destroy();
          reject(new Error(`No certificate returned for ${host}.`));
          return;
        }

        const now = new Date();
        const validFrom = new Date(cert.valid_from);
        const validTo = new Date(cert.valid_to);
        const daysUntilExpiry = Math.floor((validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

        const result: Record<string, unknown> = {
          domain: host,
          valid: authorized,
          issuer: cert.issuer?.O ?? cert.issuer?.CN ?? null,
          subject: cert.subject?.CN ?? null,
          subject_alt_names: cert.subjectaltname
            ? cert.subjectaltname.split(", ").map((s: string) => s.replace("DNS:", ""))
            : [],
          valid_from: validFrom.toISOString(),
          valid_to: validTo.toISOString(),
          days_until_expiry: daysUntilExpiry,
          is_expired: daysUntilExpiry < 0,
          is_expiring_soon: daysUntilExpiry >= 0 && daysUntilExpiry <= 30,
          serial_number: cert.serialNumber ?? null,
          fingerprint_sha256: cert.fingerprint256 ?? null,
          protocol: protocol ?? null,
          cipher_name: cipher?.name ?? null,
          cipher_version: cipher?.version ?? null,
        };

        socket.destroy();
        resolve(result);
      }
    );

    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error(`TLS connection to ${host}:${port} timed out.`));
    }, 10000);

    socket.on("error", (err) => {
      clearTimeout(timeout);
      reject(new Error(`TLS connection failed for ${host}: ${err.message}`));
    });
  });
}

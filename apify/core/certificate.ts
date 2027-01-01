/** Reads the certificate a site presents, over a connection of its own. */
import { connectTlsVetted } from "../../apps/api/src/lib/vetted-connect.js";
import { socketHost } from "../../apps/api/src/lib/target-input.js";
import { validateHost } from "../../apps/api/src/lib/url-validator.js";
import { Failure } from "./failures.js";

export interface Certificate {
  valid: boolean;
  /** Node's code for what is wrong with it, or null. */
  problem: string | null;
  issuer: string | null;
  issued_to: string | null;
  valid_from: string;
  valid_to: string;
  days_left: number;
  protocol: string | null;
}

const TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;
const first = (value: string | string[] | undefined): string | null => (Array.isArray(value) ? value[0] : value) ?? null;

export async function readCertificate(hostname: string, port = 443): Promise<Certificate> {
  await validateHost(hostname);
  const host = socketHost(hostname);
  return new Promise((resolve, reject) => {
    // Not rejected here: a certificate with a fault is an answer too.
    const socket = connectTlsVetted({ host, port, servername: host, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      if (!cert?.valid_to) {
        socket.destroy(new Error("No certificate was sent."));
        return;
      }
      const end = new Date(cert.valid_to);
      resolve({
        valid: socket.authorized,
        // Node's types say Error; what it holds is the code.
        problem: socket.authorized ? null : String((socket.authorizationError as { code?: unknown } | null)?.code ?? socket.authorizationError),
        issuer: first(cert.issuer?.O) ?? first(cert.issuer?.CN),
        issued_to: first(cert.subject?.CN),
        valid_from: new Date(cert.valid_from).toISOString(),
        valid_to: end.toISOString(),
        days_left: Math.floor((end.getTime() - Date.now()) / DAY_MS),
        protocol: socket.getProtocol(),
      });
      socket.destroy();
    });
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Failure("timeout")));
    socket.on("error", reject);
  });
}

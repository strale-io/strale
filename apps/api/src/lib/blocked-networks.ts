/**
 * Special-purpose ranges that must never be the target of a server-side
 * connection, as CIDR blocks. WP12 exit item 1 (CR-11): this replaced string
 * prefix matching, which missed whole ranges (IPv4-compatible `::/96`,
 * `100::/64`, `2001::/23`, `192.0.0.0/24`, `192.88.99.0/24`) and blocked
 * hostnames by their first letters (`fdic.gov`, `ffmpeg.org`).
 *
 * Sources: the IANA IPv4 and IPv6 Special-Purpose Address Registries, plus
 * carrier-grade NAT and multicast. IPv4-mapped IPv6 (`::ffff:0:0/96`) is
 * judged by the IPv4 table, so a mapped public address stays allowed.
 *
 * url-validator.ts applies them to our own connections, browserless-launch.ts
 * to the browser's.
 */
export const BLOCKED_V4: ReadonlyArray<[string, number]> = [
  ["0.0.0.0", 8],        // "this network"
  ["10.0.0.0", 8],       // private
  ["100.64.0.0", 10],    // carrier-grade NAT (F-0-006)
  ["127.0.0.0", 8],      // loopback
  ["169.254.0.0", 16],   // link-local, cloud metadata
  ["172.16.0.0", 12],    // private
  ["192.0.0.0", 24],     // IETF protocol assignments
  ["192.0.2.0", 24],     // documentation
  ["192.88.99.0", 24],   // 6to4 relay anycast
  ["192.168.0.0", 16],   // private
  ["198.18.0.0", 15],    // benchmarking
  ["198.51.100.0", 24],  // documentation
  ["203.0.113.0", 24],   // documentation
  ["224.0.0.0", 4],      // multicast
  ["240.0.0.0", 4],      // reserved, broadcast
];
export const BLOCKED_V6: ReadonlyArray<[string, number]> = [
  ["::", 8],             // reserved 0000::/8: unspecified, loopback, IPv4-compatible,
                         // IPv4-translated ::ffff:0:0:0/96 (mapped is judged first, by IPv4)
  ["64:ff9b::", 32],     // NAT64, well-known and local-use, incl. non-standard prefixes
  ["100::", 64],         // discard-only
  ["2001::", 23],        // IETF protocol assignments, incl. Teredo 2001::/32
  ["2001:db8::", 32],    // documentation
  ["2002::", 16],        // 6to4
  ["fc00::", 7],         // unique-local, incl. AWS metadata fd00:ec2::254
  ["fe80::", 10],        // link-local
  ["fec0::", 10],        // site-local (deprecated)
  ["ff00::", 8],         // multicast
];

/** Both tables as CIDR strings. */
export const BLOCKED_NETWORKS: readonly string[] = [...BLOCKED_V4, ...BLOCKED_V6].map(([address, prefix]) => `${address}/${prefix}`);

/**
 * Remote URL guard — the security hinge of the WebDAV adapter.
 *
 * A sync target is user-supplied, which makes it an SSRF ladder: localhost
 * admin panels, cloud metadata endpoints (169.254.169.254), internal services
 * on the LAN. assertSafeRemoteUrl refuses every reserved/private target and
 * only allows http(s). The rule is pure string/IP parsing — no network — so
 * it is exhaustively testable.
 */

const RESERVED_HOSTS = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback', 'metadata', 'metadata.google.internal']);

// Suffix block for the loopback, mDNS and internal namespaces. The dot in
// each entry keeps the match to subdomains, so bare single-label names stay
// with RESERVED_HOSTS.
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal'];

function isPrivateIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (o.some((x) => x > 255)) return true; // malformed — refuse
  const a = o[0], b = o[1];
  if (a === 0 || a === 10 || a === 127) return true; // this-network, private, loopback
  if (a === 169 && b === 254) return true; // link-local (cloud metadata lives here)
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0) return true; // test/protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved
  return false;
}

// Expands an IPv6 literal to its eight 16-bit groups. Handles the '::' fill
// and the dotted-quad tail ('::ffff:127.0.0.1'). Returns null for anything
// that is not a valid IPv6 literal.
function expandIPv6(host) {
  const halves = host.split('::');
  if (halves.length > 2) return null; // more than one '::'
  const parseSide = (side) => {
    if (!side) return [];
    const out = [];
    for (const g of side.split(':')) {
      if (g.includes('.')) {
        const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(g);
        if (!m) return null;
        const o = m.slice(1).map(Number);
        if (o.some((x) => x > 255)) return null;
        out.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
        out.push(parseInt(g, 16));
      }
    }
    return out;
  };
  const left = parseSide(halves[0]);
  const right = parseSide(halves[1]); // undefined when there is no '::'
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 2) {
    if (missing < 0) return null;
    return left.concat(new Array(missing).fill(0), right);
  }
  if (missing !== 0) return null;
  return left.concat(right);
}

// Returns the IPv4 embedded in an IPv6 literal, or null when there is none.
// Decision: every well-known embedded form goes through the same IPv4 guard
// as a bare IPv4 host, so a public embedded address stays allowed and a
// private one is refused — mapped (::ffff:0:0/96), compatible (::/96), and
// NAT64 (64:ff9b::/96 RFC 6052 well-known, 64:ff9b:1::/48 RFC 8215
// local-use).
function embeddedIPv4(host) {
  const p = expandIPv6(host);
  if (!p) return null;
  const dotted = (hi, lo) => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
  if (p.slice(0, 5).every((x) => x === 0) && p[5] === 0xffff) return dotted(p[6], p[7]); // mapped
  if (p.slice(0, 6).every((x) => x === 0)) return dotted(p[6], p[7]); // compatible
  if (p[0] === 0x64 && p[1] === 0xff9b) {
    if (p.slice(2, 6).every((x) => x === 0)) return dotted(p[6], p[7]); // NAT64 well-known /96 (RFC 6052)
    if (p[2] === 1) return dotted(p[3], p[4]); // NAT64 local-use /48 — RFC 8215 puts the IPv4 in groups 3 and 4
  }
  return null;
}

function isReservedIPv6(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h.includes(':')) return false;
  if (h === '::' || h === '::1') return true;
  const first = h.split(':')[0].replace(/^0+(?=.)/, '');
  if (first.startsWith('fe8') || first.startsWith('fe9') || first.startsWith('fea') || first.startsWith('feb')) return true; // link-local
  if (first.startsWith('fc') || first.startsWith('fd')) return true; // unique-local
  if (first.startsWith('ff')) return true; // multicast
  // A private IPv4 tail behind an IPv6 door is the classic SSRF alias; guard
  // the embedded address like a bare IPv4 host.
  const v4 = embeddedIPv4(h);
  return v4 !== null && isPrivateIPv4(v4);
}

/**
 * Throws unless url is an http(s) URL on a public host. Returns the parsed
 * URL on success so callers never string-join pieces themselves.
 *
 * Limit: this guard is pure string/IP parsing and never resolves DNS. A name
 * such as printer.local that resolves to a private address is not re-checked
 * at connect time. That resolve-then-check belongs on the desktop Rust side
 * and is tracked as follow-up work (TM-004).
 */
export function assertSafeRemoteUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('refusing invalid remote URL: ' + url);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('refusing non-http(s) remote URL scheme: ' + parsed.protocol);
  }
  // WHATWG keeps every trailing dot in the hostname ('foo.local..' stays
  // 'foo.local..'), so a single-dot strip leaves 'foo.local.' and misses
  // every BLOCKED_SUFFIXES entry. Strip all of them.
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (RESERVED_HOSTS.has(host)) {
    throw new Error('refusing reserved remote host: ' + host);
  }
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error('refusing reserved remote host: ' + host);
  }
  if (isPrivateIPv4(host) || isReservedIPv6(host)) {
    throw new Error('refusing private/reserved remote host: ' + host);
  }
  // A credentials-bearing URL leaks secrets into logs and referrers.
  if (parsed.username || parsed.password) {
    throw new Error('refusing remote URL with embedded credentials');
  }
  // Hand callers the canonical form: no brackets on IPv6 literals, no
  // trailing root dot on FQDNs.
  parsed.hostname = host.replace(/^\[|\]$/g, '');
  return parsed;
}

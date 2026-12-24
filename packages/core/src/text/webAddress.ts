// Web addresses as people type them in the Browser tab and its allow list
// (Settings > Browser). This only catches typing mistakes early and fills in
// the scheme: Rust parses the address again, by the rules browsers use, and
// decides whether it may load. (There's no `URL` here: this package has no
// DOM or Node types.)

export type ParsedWebAddress =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type ParsedSite =
  | { ok: true; site: string }
  | { ok: false; error: string };

const NOT_AN_ADDRESS =
  "This isn't an address. Enter one like example.com or localhost:3000.";
const HTTP_ONLY = "Only http and https addresses open here.";

interface Parts {
  /** "http", "https", or undefined when none was typed. */
  scheme?: string;
  hasUserinfo: boolean;
  host: string;
  /** Undefined when none was typed. */
  port?: string;
  /** The path, query and fragment. */
  rest: string;
}

// Splits an address without judging it; null for one with another scheme.
function split(text: string): Parts | null {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1].toLowerCase();
  if (scheme !== undefined && scheme !== "http" && scheme !== "https") {
    return null;
  }
  // `mailto:…`, `javascript:…`; a colon before digits is a port.
  if (scheme === undefined && /^[a-z][a-z0-9+.-]*:(?!\d|$)/i.test(text)) {
    return null;
  }
  // Browsers read a backslash as a slash.
  const bare = scheme === undefined ? text : text.slice(scheme.length + 3);
  const end = bare.search(/[/\\?#]/);
  const authority = end < 0 ? bare : bare.slice(0, end);
  const at = authority.lastIndexOf("@");
  const hostAndPort = authority.slice(at + 1);
  // The colons of an IPv6 address are inside its brackets.
  const port = /:([^:\]]*)$/.exec(hostAndPort);
  return {
    scheme,
    hasUserinfo: at >= 0,
    host: port ? hostAndPort.slice(0, port.index) : hostAndPort,
    port: port?.[1],
    rest: end < 0 ? "" : bare.slice(end),
  };
}

const isIpv4 = (host: string) =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(host) &&
  host.split(".").every((part) => Number(part) <= 255);

const isIpv6 = (host: string) => /^\[[0-9a-f:.]*:[0-9a-f:.]*\]$/i.test(host);

const isIp = (host: string) => isIpv4(host) || isIpv6(host);

const isLocalhost = (host: string) => /^(.+\.)?localhost\.?$/i.test(host);

const isLoopback = (host: string) =>
  isLocalhost(host) ||
  (isIpv4(host) && host.startsWith("127.")) ||
  host === "[::1]";

// A name: dot-separated labels, in any script, without the characters no host
// can have. One ending in a number isn't a name (nor, by now, an IP address).
function isName(host: string): boolean {
  const labels = host.replace(/\.$/, "").split(".");
  return (
    labels.every(
      (label) =>
        label !== "" &&
        label.length <= 63 &&
        !/[\s"<>\\^`{|}%*:@[\]]/.test(label),
    ) && !/^\d+$/.test(labels[labels.length - 1])
  );
}

const isPort = (port: string) =>
  /^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535;

// Whether `parts` name a server. A single word does only with something else
// that says it's an address: `localhost`, a scheme or a port.
function isServer({ scheme, host, port }: Parts): boolean {
  if (port !== undefined && !isPort(port)) return false;
  if (isIp(host)) return true;
  if (!isName(host)) return false;
  return (
    host.replace(/\.$/, "").includes(".") ||
    isLocalhost(host) ||
    scheme !== undefined ||
    port !== undefined
  );
}

/**
 * The address typed in the Browser tab, with the scheme filled in: http for
 * this computer, an IP address or a one-word name with a port (servers that
 * rarely have a certificate), https for the rest. There's no search engine, so
 * anything that isn't an address is an error.
 */
export function parseWebAddress(typed: string): ParsedWebAddress {
  const text = typed.trim();
  if (text === "") return { ok: false, error: "Enter an address." };
  const parts = split(text);
  if (parts === null) return { ok: false, error: HTTP_ONLY };
  if (
    /\s/.test(text) ||
    parts.rest.startsWith("\\") ||
    !isServer(parts) ||
    // An email address.
    (parts.hasUserinfo && parts.scheme === undefined)
  ) {
    return { ok: false, error: NOT_AN_ADDRESS };
  }
  if (parts.scheme !== undefined) return { ok: true, url: text };
  const isPlain =
    isLocalhost(parts.host) || isIp(parts.host) || !parts.host.includes(".");
  return { ok: true, url: `${isPlain ? "http" : "https"}://${text}` };
}

/**
 * The `file:` URL of a full path (or `file:` URL) typed in a browser tab's
 * address; null for anything else.
 */
export function parseFileAddress(typed: string): string | null {
  const text = typed.trim();
  if (/^file:/i.test(text)) return text;
  if (!/^(\/(?!\/)|[a-z]:[\\/])/i.test(text)) return null;
  const path = text.replace(/\\/g, "/").replace(/^(?!\/)/, "/");
  const escaped = encodeURI(path).replace(/#/g, "%23").replace(/\?/g, "%3F");
  return `file://${escaped}`;
}

/**
 * A site for the Browser tab's allow list, from what was typed or pasted: a
 * host, `*.host`, or a URL, which is reduced to its host.
 */
export function parseAllowedSite(typed: string): ParsedSite {
  const text = typed.trim();
  if (text === "") {
    return { ok: false, error: "Enter a site, like example.com." };
  }
  const parts = split(text);
  if (parts === null) return { ok: false, error: HTTP_ONLY };
  const isWildcard = parts.host.startsWith("*.");
  const host = parts.host
    .slice(isWildcard ? 2 : 0)
    .replace(/\.$/, "")
    .toLowerCase();
  if (isWildcard && (!host.includes(".") || isIp(host))) {
    return {
      ok: false,
      error: "Put a whole site after *., like *.example.com.",
    };
  }
  if (/\s/.test(text) || !isServer({ ...parts, host })) {
    return {
      ok: false,
      error: "This isn't a site. Enter one like example.com.",
    };
  }
  if (isLoopback(host)) {
    return {
      ok: false,
      error: "Your own computer always opens, so it needn't be on the list.",
    };
  }
  return { ok: true, site: isWildcard ? `*.${host}` : host };
}

/** The host a URL goes to, without its port: "" for one that has none. */
export function webAddressHost(url: string): string {
  return split(url)?.host ?? "";
}

/**
 * A loaded page's URL for reading: the site it's really on comes first, so
 * without https (http stays, being the odd one out), without a user name that
 * could pass for a site (`https://github.com@evil.com`), and without a bare
 * trailing slash.
 */
export function displayWebAddress(url: string): string {
  const parts = split(url);
  if (!parts || parts.scheme === undefined) return url;
  const { scheme, host, port, rest } = parts;
  return [
    scheme === "https" ? "" : `${scheme}://`,
    host,
    port === undefined ? "" : `:${port}`,
    rest === "/" ? "" : rest,
  ].join("");
}

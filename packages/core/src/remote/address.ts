export type ParsedAddress =
  | { ok: true; address: string }
  | { ok: false; error: string };

/**
 * The computer's address as the user typed it, as `host:port`: an IP address,
 * a name on the network or a Tailscale name, with a scheme or a path a paste
 * may bring along. The port is needed: there's no default until the desktop
 * has a server.
 */
export function parseHostAddress(text: string): ParsedAddress {
  const bare = text
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/\/.*$/, "");
  if (bare === "") return { ok: false, error: "Enter your computer's address" };
  // An IPv6 address has to be in brackets to tell its port apart.
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::(\d+))?$/i.exec(bare);
  if (!match) return { ok: false, error: "This isn't an address" };
  const port = Number(match[2]);
  if (match[2] === undefined) {
    return {
      ok: false,
      error: "Add the port, like 192.168.1.20:4000",
    };
  }
  if (port < 1 || port > 65_535) {
    return { ok: false, error: "A port is a number from 1 to 65535" };
  }
  return { ok: true, address: `${match[1]}:${port}` };
}

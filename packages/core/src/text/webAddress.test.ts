import { describe, expect, it } from "vitest";
import {
  displayWebAddress,
  parseAllowedSite,
  parseFileAddress,
  parseWebAddress,
  webAddressHost,
} from "./webAddress.ts";

const url = (typed: string) => {
  const parsed = parseWebAddress(typed);
  return parsed.ok ? parsed.url : parsed.error;
};
const site = (typed: string) => {
  const parsed = parseAllowedSite(typed);
  return parsed.ok ? parsed.site : parsed.error;
};

describe("parseWebAddress", () => {
  it.each([
    ["localhost", "http://localhost"],
    ["localhost:3000", "http://localhost:3000"],
    ["LOCALHOST:3000/a?b#c", "http://LOCALHOST:3000/a?b#c"],
    ["app.localhost:5173", "http://app.localhost:5173"],
    ["127.0.0.1:8080/x", "http://127.0.0.1:8080/x"],
    ["[::1]:3000", "http://[::1]:3000"],
    ["[::1]", "http://[::1]"],
    ["192.168.1.20:4000", "http://192.168.1.20:4000"],
    ["devbox:3000/x", "http://devbox:3000/x"],
  ])("gives this computer and bare servers http: %s", (typed, expected) => {
    expect(url(typed)).toBe(expected);
  });

  it.each([
    ["example.com", "https://example.com"],
    ["  example.com/path ", "https://example.com/path"],
    ["example.com:8443/a", "https://example.com:8443/a"],
    ["example.com?q=a:b", "https://example.com?q=a:b"],
    ["münchen.de", "https://münchen.de"],
    ["例え.テスト", "https://例え.テスト"],
    ["localhost.example.com", "https://localhost.example.com"],
  ])("gives a site https: %s", (typed, expected) => {
    expect(url(typed)).toBe(expected);
  });

  it.each([
    "http://example.com",
    "https://example.com/a?b=c#d",
    "HTTPS://Example.com",
    "https://localhost:8443",
    "http://devbox/",
    "https://user:secret@example.com/",
  ])("keeps an explicit http or https: %s", (typed) => {
    expect(url(typed)).toBe(typed);
  });

  it.each([
    "file:///etc/passwd",
    "ftp://example.com",
    "javascript:alert(1)",
    "about:blank",
    "data:text/html,hi",
    "mailto:me@example.com",
    "tauri://localhost",
  ])("refuses another scheme: %s", (typed) => {
    expect(url(typed)).toBe("Only http and https addresses open here.");
  });

  it.each([
    "weather",
    "how do tabs work",
    "example.com how",
    "me@example.com",
    "example..com",
    ".com",
    "3.14",
    "999.1.1.1",
    "example.com:99999",
    "example.com:0",
    "example.com:",
    "http://",
    "https:///path",
    "https://good.com\\@evil.com",
    "*.example.com",
    "[::1",
  ])("has no search engine to fall back on: %s", (typed) => {
    expect(url(typed)).toMatch(/^This isn't an address/);
  });

  it("asks for something when it's empty", () => {
    expect(url("  ")).toBe("Enter an address.");
  });
});

describe("parseAllowedSite", () => {
  it.each([
    ["example.com", "example.com"],
    ["Example.COM.", "example.com"],
    ["*.example.com", "*.example.com"],
    ["https://docs.example.com:8443/a/b?c#d", "docs.example.com"],
    ["https://*.example.com/", "*.example.com"],
    ["https://github.com@evil.com/login", "evil.com"],
    ["192.168.1.20:4000", "192.168.1.20"],
    ["http://devbox/", "devbox"],
    ["münchen.de", "münchen.de"],
  ])("reduces %s to its host", (typed, expected) => {
    expect(site(typed)).toBe(expected);
  });

  it.each(["*", "*.com", "*.", "*.192.168.1.1", "*.*.com"])(
    "refuses a wildcard over too much: %s",
    (typed) => {
      expect(parseAllowedSite(typed).ok).toBe(false);
    },
  );

  it.each(["github", "two words.com", "exa*mple.com", "a..b"])(
    "refuses what isn't a site: %s",
    (typed) => {
      expect(site(typed)).toMatch(/^This isn't a site/);
    },
  );

  it.each(["localhost:3000", "127.0.0.1", "http://[::1]:80", "a.localhost"])(
    "says this computer needn't be listed: %s",
    (typed) => {
      expect(site(typed)).toMatch(/^Your own computer/);
    },
  );

  it("refuses other schemes and nothing at all", () => {
    expect(site("ftp://example.com")).toMatch(/^Only http/);
    expect(site("")).toMatch(/^Enter a site/);
  });
});

describe("a loaded page's address", () => {
  it.each([
    ["https://example.com/", "example.com"],
    ["https://example.com/a?b", "example.com/a?b"],
    ["http://localhost:3000/", "http://localhost:3000"],
    ["https://github.com@evil.com/login", "evil.com/login"],
    ["", ""],
  ])("puts the real site first: %s", (from, expected) => {
    expect(displayWebAddress(from)).toBe(expected);
  });

  it("names its host", () => {
    expect(webAddressHost("http://localhost:3000/a")).toBe("localhost");
    expect(webAddressHost("https://github.com@evil.com:8/")).toBe("evil.com");
    expect(webAddressHost("http://[::1]:3000/")).toBe("[::1]");
    expect(webAddressHost("")).toBe("");
  });
});

describe("parseFileAddress", () => {
  it.each([
    ["/p/a b.html", "file:///p/a%20b.html"],
    ["/p/50%#1?.html", "file:///p/50%25%231%3F.html"],
    ["C:\\p\\a.html", "file:///C:/p/a.html"],
    ["file:///p/a.html", "file:///p/a.html"],
    ["localhost:3000/a.html", null],
    ["example.com", null],
    ["//example.com", null],
    ["", null],
  ])("%s", (typed, expected) => {
    expect(parseFileAddress(typed)).toBe(expected);
  });
});

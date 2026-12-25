//! Which addresses the Browser tab may load. The user keeps the list
//! (`DevicePreferences::browser_allowed_sites`); everything not on it is refused,
//! except this computer's own servers. Pure: the desktop shell asks before
//! every navigation, redirect and frame, and does the refusing.
//!
//! An entry is a host and nothing else: `example.com` allows it and
//! `www.example.com` (and the other way round), `*.example.com` allows it and
//! every subdomain. Any port, http or https. Addresses and entries go through
//! the same parser (`url`, the WHATWG rules browsers use), so what's compared
//! is the host a request would really go to: no userinfo, lower case,
//! punycode, IP addresses in their one canonical form.

use std::collections::BTreeSet;
use url::{Host, Url};

/// What `Rules::judge` says about an address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Allowed,
    /// `host` is what the user would have to allow; empty when nothing they
    /// could allow would let it load (another scheme, the app's own origin,
    /// not an address).
    Refused {
        host: String,
    },
}

/// The rules for one tab at one moment.
#[derive(Debug, Clone, Copy, Default)]
pub struct Rules<'a> {
    /// `DevicePreferences::browser_allowed_sites`, normalised.
    pub sites: &'a [String],
    /// Hosts allowed once, for this tab.
    pub once: &'a [String],
    /// Where the app's own frontend is served from, when that's http (the dev
    /// server): never allowed, since Tauri trusts a page from there.
    pub own: &'a [Url],
}

impl Rules<'_> {
    pub fn judge(&self, address: &str) -> Verdict {
        let refused = |host: &str| Verdict::Refused { host: host.into() };
        let Ok(url) = Url::parse(address) else {
            return refused("");
        };
        // Empty documents: no request, and nothing in them but what the page
        // that opened them wrote.
        if url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc") {
            return Verdict::Allowed;
        }
        if !matches!(url.scheme(), "http" | "https") {
            return refused("");
        }
        let Some(host) = url.host().and_then(host_name) else {
            return refused("");
        };
        if self.own.iter().any(|own| is_same_server(own, &url)) {
            return refused("");
        }
        let is_allowed = is_loopback(&host)
            || self
                .sites
                .iter()
                .chain(self.once)
                .any(|entry| entry_allows(entry, &host));
        if is_allowed {
            Verdict::Allowed
        } else {
            refused(&host)
        }
    }
}

/// A parsed host as text: a name without the root's trailing dot, or an IP
/// address (IPv6 in brackets). `None` for a name with an empty label.
fn host_name<S: AsRef<str>>(host: Host<S>) -> Option<String> {
    match host {
        Host::Domain(name) => {
            let name = name.as_ref();
            let name = name.strip_suffix('.').unwrap_or(name);
            (!name.split('.').any(str::is_empty)).then(|| name.to_ascii_lowercase())
        }
        Host::Ipv4(ip) => Some(ip.to_string()),
        Host::Ipv6(ip) => Some(format!("[{ip}]")),
    }
}

/// `localhost`, `*.localhost`, 127.0.0.0/8 and `[::1]`; `host` is normalised.
fn is_loopback(host: &str) -> bool {
    host == "localhost"
        || host.ends_with(".localhost")
        || host == "[::1]"
        || host
            .parse::<std::net::Ipv4Addr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// The same port on the same host, or on another name of this computer
/// (`127.0.0.1:1420` is the dev server at `localhost:1420` too).
fn is_same_server(own: &Url, url: &Url) -> bool {
    let host = |url: &Url| url.host().and_then(host_name);
    let (Some(own_host), Some(url_host)) = (host(own), host(url)) else {
        return false;
    };
    own.port_or_known_default() == url.port_or_known_default()
        && (own_host == url_host || (is_loopback(&own_host) && is_loopback(&url_host)))
}

/// Both normalised.
fn entry_allows(entry: &str, host: &str) -> bool {
    let is_under = |host: &str, domain: &str| {
        host.strip_suffix(domain)
            .is_some_and(|sub| sub.ends_with('.'))
    };
    match entry.strip_prefix("*.") {
        Some(domain) => host == domain || is_under(host, domain),
        None => {
            host == entry
                || host.strip_prefix("www.") == Some(entry)
                || entry.strip_prefix("www.") == Some(host)
        }
    }
}

/// One host, as the list keeps it, or `None` when it isn't just a host.
pub fn normalize_host(host: &str) -> Option<String> {
    let host = host.trim();
    // Not forbidden in a host by the URL rules, but only ever a wildcard here.
    if host.contains('*') {
        return None;
    }
    if let Ok(ip) = host.parse::<std::net::Ipv6Addr>() {
        return host_name(Host::<&str>::Ipv6(ip));
    }
    host_name(Host::parse(host).ok()?)
}

/// One entry of the list, or `None` for what the list doesn't take: a scheme,
/// port or path, a bare `*`, a wildcard on an IP address or over a whole
/// top-level domain (`*.com`).
pub fn normalize_entry(entry: &str) -> Option<String> {
    let entry = entry.trim();
    let Some(domain) = entry.strip_prefix("*.") else {
        return normalize_host(entry);
    };
    let domain = normalize_host(domain)?;
    let is_name = domain.contains('.') && matches!(Host::parse(&domain), Ok(Host::Domain(_)));
    is_name.then(|| format!("*.{domain}"))
}

/// The whole list: each entry normalised, once, sorted; the rest dropped.
pub fn normalize_list(entries: Vec<String>) -> Vec<String> {
    entries
        .iter()
        .filter_map(|entry| normalize_entry(entry))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

/// The address someone typed. One without a scheme gets https, or http on
/// this computer and on a bare IP address. Not judged yet.
pub fn typed_address(typed: &str) -> Option<Url> {
    let typed = typed.trim();
    if typed.is_empty() {
        return None;
    }
    let lower = typed.to_ascii_lowercase();
    if lower.contains("://") || lower.starts_with("http:") || lower.starts_with("https:") {
        return Url::parse(typed).ok();
    }
    if lower == "about:blank" {
        return Url::parse(&lower).ok();
    }
    let url = Url::parse(&format!("https://{typed}")).ok()?;
    let is_plain = match url.host()? {
        Host::Domain(_) => is_loopback(&host_name(url.host()?)?),
        Host::Ipv4(_) | Host::Ipv6(_) => true,
    };
    if is_plain {
        // Parsed again rather than `set_scheme`, which would keep 443 hidden.
        return Url::parse(&format!("http://{typed}")).ok();
    }
    Some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn judge(sites: &[&str], address: &str) -> Verdict {
        let sites = normalize_list(sites.iter().map(|s| s.to_string()).collect());
        Rules {
            sites: &sites,
            ..Default::default()
        }
        .judge(address)
    }

    #[track_caller]
    fn allowed(sites: &[&str], address: &str) {
        assert_eq!(judge(sites, address), Verdict::Allowed, "{address}");
    }

    #[track_caller]
    fn refused(sites: &[&str], address: &str, host: &str) {
        let expected = Verdict::Refused { host: host.into() };
        assert_eq!(judge(sites, address), expected, "{address}");
    }

    #[test]
    fn nothing_but_this_computer_is_allowed_by_default() {
        refused(&[], "https://example.com/", "example.com");
        refused(&[], "http://192.168.1.10/", "192.168.1.10");
        refused(&[], "http://10.0.0.1:8080/", "10.0.0.1");
        for address in [
            "http://localhost/",
            "http://localhost:3000/a?b#c",
            "https://localhost:8443/",
            "http://LOCALHOST:3000/",
            "http://localhost.:3000/",
            "http://app.localhost:3000/",
            "http://a.b.localhost/",
            "http://127.0.0.1:5173/",
            "http://127.9.8.7/",
            "http://[::1]:3000/",
            "http://[0:0:0:0:0:0:0:1]/",
        ] {
            allowed(&[], address);
        }
    }

    #[test]
    fn names_that_only_look_like_this_computer_are_refused() {
        refused(&[], "http://localhost.evil.com/", "localhost.evil.com");
        refused(&[], "http://127.0.0.1.evil.com/", "127.0.0.1.evil.com");
        refused(&[], "http://notlocalhost/", "notlocalhost");
        refused(&[], "http://0.0.0.0:3000/", "0.0.0.0");
        refused(&[], "http://[::]/", "[::]");
        refused(&[], "http://[::ffff:127.0.0.1]/", "[::ffff:127.0.0.1]");
        refused(&[], "http://128.0.0.1/", "128.0.0.1");
    }

    #[test]
    fn an_ip_address_is_judged_by_its_value_however_its_written() {
        for address in [
            "http://2130706433/",
            "http://0x7f000001/",
            "http://0x7f.1/",
            "http://0177.0.0.1/",
            "http://127.1/",
            "http://127.0.0.1./",
        ] {
            allowed(&[], address);
        }
        refused(&[], "http://3232235777/", "192.168.1.1");
        refused(&[], "http://0xC0A80101/", "192.168.1.1");
        allowed(&["192.168.1.1"], "http://3232235777:8080/");
        allowed(&["3232235777"], "http://192.168.1.1/");
        allowed(&["2001:DB8::1"], "http://[2001:db8:0::1]:80/");
        allowed(&["[2001:db8::1]"], "https://[2001:db8::1]/");
        refused(&["192.168.1.1"], "http://192.168.1.10/", "192.168.1.10");
        refused(&[], "http://256.256.256.256/", "");
    }

    #[test]
    fn a_host_allows_itself_and_its_www_twin_only() {
        for address in [
            "https://example.com/",
            "http://example.com/",
            "https://example.com:8443/x",
            "https://www.example.com/",
            "https://EXAMPLE.com/",
            "https://example.com./",
        ] {
            allowed(&["example.com"], address);
        }
        allowed(&["www.example.com"], "https://example.com/");
        allowed(&["www.example.com"], "https://www.example.com/");
        refused(&["example.com"], "https://a.example.com/", "a.example.com");
        refused(
            &["example.com"],
            "https://www.www.example.com/",
            "www.www.example.com",
        );
        refused(
            &["www.example.com"],
            "https://a.example.com/",
            "a.example.com",
        );
        refused(&["a.example.com"], "https://example.com/", "example.com");
        refused(
            &["example.com"],
            "https://notexample.com/",
            "notexample.com",
        );
        refused(
            &["example.com"],
            "https://example.com.evil.com/",
            "example.com.evil.com",
        );
        refused(&["example.com"], "https://example.co/", "example.co");
        refused(&["example.com"], "https://example.com../", "");
    }

    #[test]
    fn a_wildcard_allows_the_domain_and_every_subdomain() {
        for address in [
            "https://example.com/",
            "https://www.example.com/",
            "https://a.b.example.com/",
        ] {
            allowed(&["*.example.com"], address);
        }
        refused(
            &["*.example.com"],
            "https://badexample.com/",
            "badexample.com",
        );
        refused(
            &["*.example.com"],
            "https://example.com.evil.com/",
            "example.com.evil.com",
        );
        refused(&["*.example.com"], "https://com/", "com");
    }

    #[test]
    fn userinfo_and_odd_separators_dont_hide_the_real_host() {
        let sites = &["github.com"];
        refused(sites, "https://github.com@evil.com/", "evil.com");
        refused(sites, "https://github.com:pass@evil.com/", "evil.com");
        refused(sites, "https://github.com%2F@evil.com/", "evil.com");
        refused(sites, "https://evil.com/@github.com", "evil.com");
        refused(sites, "https://evil.com\\@github.com/", "evil.com");
        refused(sites, "https://evil.com#@github.com/", "evil.com");
        refused(sites, "https://evil.com?@github.com/", "evil.com");
        refused(sites, "https:evil.com", "evil.com");
        refused(sites, "https:\\\\evil.com", "evil.com");
        refused(&[], "http://localhost@evil.com/", "evil.com");
        allowed(sites, "https://me@github.com/");
        // Tabs and newlines are dropped by the URL rules.
        refused(sites, "https://ev\til.c\nom/", "evil.com");
    }

    #[test]
    fn unicode_hosts_are_compared_as_punycode() {
        allowed(&["bücher.example"], "https://xn--bcher-kva.example/");
        allowed(&["xn--bcher-kva.example"], "https://BÜCHER.example/");
        // A Cyrillic "а" is another site.
        refused(&["apple.com"], "https://аpple.com/", "xn--pple-43d.com");
        // Full-width letters and dots are the plain ones.
        allowed(&["example.com"], "https://ｅｘａｍｐｌｅ。com/");
        // Punycode that decodes to nothing valid isn't a host.
        refused(&["*.example.com"], "https://xn--a.example.com/", "");
    }

    #[test]
    fn only_http_and_https_load() {
        for address in [
            "file:///etc/passwd",
            "ftp://example.com/",
            "tauri://localhost/",
            "asset://localhost/%2Fetc%2Fpasswd",
            "ipc://localhost/get_preferences",
            "javascript:alert(1)",
            "data:text/html,hi",
            "blob:https://example.com/1",
            "view-source:https://example.com/",
            "mailto:a@example.com",
            "about:config",
            "ws://localhost/",
            "",
            "example.com",
            "https://",
            "https:///",
        ] {
            refused(&["example.com", "localhost"], address, "");
        }
        allowed(&[], "about:blank");
        allowed(&[], "about:blank#x");
        allowed(&[], "about:srcdoc");
    }

    #[test]
    fn the_apps_own_server_is_never_allowed() {
        let own = [Url::parse("http://localhost:1420").unwrap()];
        let sites = ["localhost".to_string(), "127.0.0.1".to_string()];
        let rules = Rules {
            sites: &sites,
            once: &sites,
            own: &own,
        };
        for address in [
            "http://localhost:1420/",
            "http://localhost.:1420/",
            "http://LOCALHOST:1420/index.html",
            "https://localhost:1420/",
            "http://127.0.0.1:1420/",
            "http://2130706433:1420/",
            "http://[::1]:1420/",
            "http://x.localhost:1420/",
            "http://user@localhost:1420/",
        ] {
            let expected = Verdict::Refused {
                host: String::new(),
            };
            assert_eq!(rules.judge(address), expected, "{address}");
        }
        assert_eq!(rules.judge("http://localhost:3000/"), Verdict::Allowed);
        assert_eq!(rules.judge("http://localhost/"), Verdict::Allowed);

        let own = [Url::parse("https://app.example.com/ui").unwrap()];
        let sites = ["*.example.com".to_string()];
        let rules = Rules {
            sites: &sites,
            own: &own,
            ..Default::default()
        };
        assert_ne!(
            rules.judge("https://app.example.com:443/"),
            Verdict::Allowed
        );
        assert_eq!(rules.judge("https://example.com/"), Verdict::Allowed);
    }

    #[test]
    fn a_host_allowed_once_follows_the_same_rules() {
        let once = [normalize_host("Example.com").unwrap()];
        let rules = Rules {
            once: &once,
            ..Default::default()
        };
        assert_eq!(rules.judge("https://www.example.com/"), Verdict::Allowed);
        assert_ne!(rules.judge("https://a.example.com/"), Verdict::Allowed);
    }

    #[test]
    fn entries_are_normalised_and_anything_else_is_dropped() {
        for (entry, kept) in [
            (" Example.COM ", Some("example.com")),
            ("example.com.", Some("example.com")),
            ("bücher.example", Some("xn--bcher-kva.example")),
            ("*.Example.com", Some("*.example.com")),
            ("*.bücher.example", Some("*.xn--bcher-kva.example")),
            ("intranet", Some("intranet")),
            ("0x7f.1", Some("127.0.0.1")),
            ("::1", Some("[::1]")),
            ("[2001:DB8::1]", Some("[2001:db8::1]")),
            ("", None),
            ("*", None),
            ("*.", None),
            ("*.*", None),
            ("*.com", None),
            ("*.com.", None),
            ("*.localhost", None),
            ("*.*.example.com", None),
            ("a.*.com", None),
            ("*example.com", None),
            ("example.*", None),
            ("*.127.0.0.1", None),
            ("*.[::1]", None),
            ("*.::1", None),
            ("https://example.com", None),
            ("example.com:8080", None),
            ("example.com/path", None),
            ("me@example.com", None),
            ("exa mple.com", None),
            ("a..com", None),
            (".example.com", None),
            (".", None),
            ("example.com?x", None),
        ] {
            assert_eq!(normalize_entry(entry).as_deref(), kept, "{entry:?}");
        }
    }

    #[test]
    fn the_list_is_sorted_with_each_entry_once() {
        let list = ["b.com", "*", "B.com.", "a.com", "*.a.com", "nope/", "a.com"];
        assert_eq!(
            normalize_list(list.iter().map(|s| s.to_string()).collect()),
            ["*.a.com", "a.com", "b.com"]
        );
    }

    #[test]
    fn a_typed_address_gets_a_scheme() {
        for (typed, url) in [
            ("example.com", Some("https://example.com/")),
            (" example.com/a?b ", Some("https://example.com/a?b")),
            ("example.com:8080", Some("https://example.com:8080/")),
            ("localhost:3000/x", Some("http://localhost:3000/x")),
            ("app.localhost", Some("http://app.localhost/")),
            ("127.0.0.1:443", Some("http://127.0.0.1:443/")),
            ("[::1]:80", Some("http://[::1]/")),
            ("192.168.1.2", Some("http://192.168.1.2/")),
            ("HTTP://Example.com", Some("http://example.com/")),
            ("https://a@b.com", Some("https://a@b.com/")),
            ("about:blank", Some("about:blank")),
            ("file:///etc/passwd", Some("file:///etc/passwd")),
            ("javascript:alert(1)", None),
            ("mailto:a", None),
            ("two words", None),
            ("", None),
        ] {
            assert_eq!(
                typed_address(typed).as_ref().map(Url::as_str),
                url,
                "{typed:?}"
            );
        }
    }
}

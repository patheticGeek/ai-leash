//! How a phone finds this computer: the service `_ai-leash._tcp` announced
//! on the local network (mDNS/DNS-SD, what printers use), and the addresses
//! Settings shows for typing in by hand. Announcements don't cross
//! Tailscale, so over it the address is typed.

use mdns_sd::{ServiceDaemon, ServiceInfo};
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::time::Duration;

/// As `Discovery.kt` in the phone app browses for.
const SERVICE: &str = "_ai-leash._tcp.local.";
/// The TXT entry with the computer's id (`RemoteHost::id`), by which a phone
/// leaves out those it already has.
const ID_KEY: &str = "id";
/// The longest DNS label (RFC 1035): a longer name is cut to it.
const NAME_BYTES: usize = 63;
/// How long quitting waits for "it's gone" to be sent.
const GOODBYE: Duration = Duration::from_millis(500);

/// The service, announced until this is dropped.
pub struct Announcement {
    daemon: ServiceDaemon,
    fullname: String,
}

impl Announcement {
    /// If something else on the network already has the name, mdns-sd announces
    /// this as "name (2)" instead, and takes that back in the end (RFC 6762,
    /// section 9; `a_taken_name_gets_a_number`).
    pub fn new(name: &str, port: u16, id: &str) -> mdns_sd::Result<Self> {
        let daemon = ServiceDaemon::new()?;
        // A host name of our own: the system's mDNS responder (Avahi,
        // Bonjour) already answers for the computer's.
        let host = format!("ai-leash-{}.local.", uuid::Uuid::new_v4().simple());
        let service = service(name, &host, port, id)?;
        let fullname = service.get_fullname().to_string();
        daemon.register(service)?;
        Ok(Self { daemon, fullname })
    }
}

impl Drop for Announcement {
    fn drop(&mut self) {
        // Says goodbye, so the phones' lists don't keep a computer that left.
        if let Ok(done) = self.daemon.unregister(&self.fullname) {
            let _ = done.recv_timeout(GOODBYE);
        }
        let _ = self.daemon.shutdown();
    }
}

fn service(name: &str, host: &str, port: u16, id: &str) -> mdns_sd::Result<ServiceInfo> {
    let about = [(ID_KEY, id)];
    Ok(ServiceInfo::new(SERVICE, label(name), host, "", port, &about[..])?.enable_addr_auto())
}

fn label(name: &str) -> &str {
    let mut end = name.len().min(NAME_BYTES);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    &name[..end]
}

/// Where a phone reaches this computer.
#[derive(Debug, Default, PartialEq)]
pub struct Addresses {
    pub lan: Option<Ipv4Addr>,
    pub tailscale: Option<Ipv4Addr>,
}

pub fn addresses() -> Addresses {
    let interfaces: Vec<(String, Ipv4Addr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_link_local() => Some((i.name, ip)),
            _ => None,
        })
        .collect();
    pick(&interfaces, default_route())
}

/// The address this computer uses for the internet, which on a network with
/// a router is its LAN one. No packet is sent: connecting a UDP socket only
/// looks up the route (the address is one reserved for documentation).
fn default_route() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) => Some(ip),
        IpAddr::V6(_) => None,
    }
}

fn pick(interfaces: &[(String, Ipv4Addr)], default_route: Option<Ipv4Addr>) -> Addresses {
    let is_tailscale = |(name, ip): &&(String, Ipv4Addr)| {
        // Tailscale's addresses are all in 100.64.0.0/10, on an interface
        // called tailscale0 (Linux), Tailscale (Windows) or utunN (macOS).
        let [a, b, ..] = ip.octets();
        let name = name.to_lowercase();
        a == 100
            && (64..128).contains(&b)
            && (name.contains("tailscale") || name.starts_with("utun"))
    };
    let tailscale = interfaces.iter().find(is_tailscale).map(|(_, ip)| *ip);
    let lan = interfaces
        .iter()
        .filter(|i| !is_tailscale(i))
        .map(|(_, ip)| *ip)
        .find(|ip| Some(*ip) == default_route)
        // The default route is a VPN's, or there's none: a private address
        // that isn't a container network's.
        .or_else(|| {
            interfaces
                .iter()
                .filter(|i| !is_tailscale(i) && !is_virtual(&i.0))
                .map(|(_, ip)| *ip)
                .find(Ipv4Addr::is_private)
        });
    Addresses { lan, tailscale }
}

fn is_virtual(interface: &str) -> bool {
    ["docker", "br-", "veth", "virbr", "vmnet", "vEthernet"]
        .iter()
        .any(|prefix| interface.starts_with(prefix))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(interfaces: &[(&str, [u8; 4])], default_route: Option<[u8; 4]>) -> Addresses {
        let interfaces: Vec<_> = interfaces
            .iter()
            .map(|(name, ip)| (name.to_string(), Ipv4Addr::from(*ip)))
            .collect();
        pick(&interfaces, default_route.map(Ipv4Addr::from))
    }

    #[test]
    fn shows_the_lan_address_and_tailscales() {
        let all = [
            ("docker0", [172, 17, 0, 1]),
            ("wlan0", [192, 168, 1, 20]),
            ("tailscale0", [100, 101, 102, 103]),
        ];
        let expected = Addresses {
            lan: Some([192, 168, 1, 20].into()),
            tailscale: Some([100, 101, 102, 103].into()),
        };
        assert_eq!(on(&all, Some([192, 168, 1, 20])), expected);
        // Everything goes through an exit node, or nowhere.
        assert_eq!(on(&all, Some([100, 101, 102, 103])), expected);
        assert_eq!(on(&all, None), expected);
        assert_eq!(on(&all[..1], None), Addresses::default());
        // A carrier's own 100.64/10 address isn't Tailscale's.
        assert_eq!(
            on(&[("wwan0", [100, 70, 0, 2])], Some([100, 70, 0, 2])),
            Addresses {
                lan: Some([100, 70, 0, 2].into()),
                tailscale: None
            }
        );
    }

    /// Announces on the real network, so only by hand:
    /// `cargo test a_taken_name -- --ignored`.
    #[test]
    #[ignore = "needs a network with multicast"]
    fn a_taken_name_gets_a_number() {
        use mdns_sd::ServiceEvent;
        use std::time::Instant;

        let name = format!("clash {}", &uuid::Uuid::new_v4().to_string()[..8]);
        let numbered = format!("{name} (2)");
        let browser = ServiceDaemon::new().unwrap();
        let events = browser.browse(SERVICE).unwrap();
        // Waits for the first event `pick` takes, of those about these two.
        let wait = |pick: fn(ServiceEvent) -> Option<(String, u16)>| {
            let until = Instant::now() + Duration::from_secs(10);
            loop {
                let event = events.recv_deadline(until).expect("no such event");
                match pick(event) {
                    Some((fullname, port)) if fullname.starts_with(&name) => {
                        break (fullname.replace(&format!(".{SERVICE}"), ""), port);
                    }
                    _ => {}
                }
            }
        };
        let found = |event| match event {
            ServiceEvent::ServiceResolved(s) => Some((s.fullname.clone(), s.port)),
            _ => None,
        };
        let lost = |event| match event {
            ServiceEvent::ServiceRemoved(_, fullname) => Some((fullname, 0)),
            _ => None,
        };

        let _first = Announcement::new(&name, 4001, "a").unwrap();
        assert_eq!(wait(found), (name.clone(), 4001));
        let second = Announcement::new(&name, 4002, "b").unwrap();
        loop {
            // The first can be told again, on another interface.
            let (is, port) = wait(found);
            if port == 4002 {
                assert_eq!(is, numbered);
                break;
            }
            assert_eq!(is, name);
        }
        drop(second);
        assert_eq!(wait(lost).0, numbered);
        let _ = browser.shutdown();
    }

    #[test]
    fn the_announcement_says_which_computer_it_is() {
        let service = service("studio", "host.local.", 4000, "the-id").unwrap();
        assert_eq!(service.get_property_val_str("id"), Some("the-id"));
    }

    #[test]
    fn a_long_name_is_cut_between_characters() {
        assert_eq!(label("studio"), "studio");
        assert_eq!(label(&"é".repeat(40)).len(), 62);
    }
}

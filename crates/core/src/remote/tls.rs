//! The certificate this computer shows phones. It's self-signed, so it says
//! nothing by itself: a phone remembers it (its SHA-256) from when it was let
//! in, and from then on talks to nothing else. So it's made once and kept; with
//! another one, every phone has to be added again.

use std::fs::OpenOptions;
use std::io::{self, ErrorKind, Write};
use std::path::Path;
use std::sync::Arc;
use tokio_rustls::rustls::crypto::ring;
use tokio_rustls::rustls::pki_types::pem::PemObject;
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivateKeyDer};
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::TlsAcceptor;

/// What a TLS connection's first byte is (a handshake record, RFC 8446 5.1),
/// and an HTTP request's never.
pub const FIRST_BYTE: u8 = 0x16;

/// With the certificate and its key in `path`, made if there's no such file. One
/// that can't be read is an error, never replaced: that would lock out every
/// phone.
pub fn acceptor(path: &Path) -> io::Result<TlsAcceptor> {
    let pem = match std::fs::read(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => create(path)?,
        read => read?,
    };
    let unusable = |e: String| io::Error::other(format!("{} is unusable: {e}", path.display()));
    let certificate = CertificateDer::from_pem_slice(&pem).map_err(|e| unusable(e.to_string()))?;
    let key = PrivateKeyDer::from_pem_slice(&pem).map_err(|e| unusable(e.to_string()))?;
    let config = ServerConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_safe_default_protocol_versions()
        .and_then(|config| {
            config
                .with_no_client_auth()
                .with_single_cert(vec![certificate], key)
        })
        .map_err(|e| unusable(e.to_string()))?;
    Ok(TlsAcceptor::from(Arc::new(config)))
}

fn create(path: &Path) -> io::Result<Vec<u8>> {
    // No names in it: phones don't look at them, and anyone can read them.
    let made = rcgen::generate_simple_self_signed(Vec::new()).map_err(io::Error::other)?;
    let pem = made.cert.pem() + &made.signing_key.serialize_pem();

    // Under another name until it's whole.
    let unfinished = path.with_extension("pem.new");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&unfinished)?;
    file.write_all(pem.as_bytes())?;
    file.sync_all()?;
    std::fs::rename(&unfinished, path)?;
    Ok(pem.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_made_once_for_this_user_alone_and_never_replaced() {
        let t = crate::app_context::tests::test_context();
        let path = t.ctx.paths.versioned_file("remote-certificate", "pem");
        assert!(acceptor(&path).is_ok());
        let made = std::fs::read(&path).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        assert!(acceptor(&path).is_ok());
        assert_eq!(std::fs::read(&path).unwrap(), made);

        std::fs::write(&path, "broken").unwrap();
        let error = acceptor(&path).err().unwrap().to_string();
        assert!(error.contains("remote-certificate"), "{error}");
        assert_eq!(std::fs::read(&path).unwrap(), b"broken");
    }
}

//! `asset://`, which serves stored attachments to the app, for the main
//! webview only. Tauri's own handler answers every webview, and lets any page
//! show the images in it.
//!
//! Tauri doesn't export its handler, so `get_response` is a copy of it (tauri
//! 2.13.1, `src/protocol/asset.rs`, Apache-2.0 OR MIT): the same scope check,
//! MIME types, ranges and statuses. Compare the two when updating Tauri.

use crate::ipc_guard::MAIN;
use http_range::HttpRange;
use std::{borrow::Cow, io::SeekFrom, path::Path};
use tauri::{
    http::{header::*, Method, Request, Response, StatusCode},
    path::SafePathBuf,
    utils::{config::FrontendDist, mime_type::MimeType},
    Manager, Runtime, UriSchemeContext, UriSchemeResponder, Url,
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
};

/// The handler for `register_asynchronous_uri_scheme_protocol("asset", ...)`.
pub fn respond<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if ctx.webview_label() != MAIN {
        return responder.respond(refusal());
    }
    let app = ctx.app_handle();
    let scope = app.asset_protocol_scope();
    let origin = app_origin(&app.config().build);
    tauri::async_runtime::spawn(async move {
        let response = get_response(request, |path| scope.is_allowed(path), &origin).await;
        responder.respond(response.unwrap_or_else(|e| {
            let mut response = Response::new(e.to_string().into_bytes().into());
            *response.status_mut() = StatusCode::INTERNAL_SERVER_ERROR;
            let headers = response.headers_mut();
            headers.insert(CONTENT_TYPE, HeaderValue::from_static("text/plain"));
            if let Ok(origin) = HeaderValue::from_str(&origin) {
                headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, origin);
            }
            response
        }));
    });
}

/// What any other webview gets: nothing, readable by no origin.
fn refusal() -> Response<Cow<'static, [u8]>> {
    let mut response = Response::new(Cow::Borrowed(&[][..]));
    *response.status_mut() = StatusCode::FORBIDDEN;
    response
}

/// The address the frontend is loaded from when that's a server: the dev one,
/// or a `frontendDist` that's a URL.
pub fn app_url(build: &tauri::utils::config::BuildConfig) -> Option<Url> {
    if tauri::is_dev() {
        return build.dev_url.clone();
    }
    match &build.frontend_dist {
        Some(FrontendDist::Url(url)) => Some(url.clone()),
        _ => None,
    }
}

/// The main webview's origin, the one allowed to read what's served.
fn app_origin(build: &tauri::utils::config::BuildConfig) -> String {
    match app_url(build) {
        Some(url) => origin_of(&url),
        None => "tauri://localhost".to_string(),
    }
}

fn origin_of(url: &Url) -> String {
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    match url.host() {
        Some(host) => format!("{}://{host}{port}", url.scheme()),
        None => "null".to_string(),
    }
}

async fn get_response(
    request: Request<Vec<u8>>,
    is_in_scope: impl Fn(&Path) -> bool,
    window_origin: &str,
) -> Result<Response<Cow<'static, [u8]>>, Box<dyn std::error::Error>> {
    // skip leading `/`
    let path = request.uri().path().as_bytes();
    let path = percent_encoding::percent_decode(path.strip_prefix(b"/").unwrap_or(path))
        .decode_utf8_lossy();

    let mut resp = Response::builder().header("Access-Control-Allow-Origin", window_origin);

    let safe_path = match SafePathBuf::new(path.as_ref().into()) {
        Ok(path) => path,
        Err(e) => {
            eprintln!("[asset] asset protocol path \"{path}\" is not valid: {e}");
            return resp.status(403).body(Vec::new().into()).map_err(Into::into);
        }
    };

    if !is_in_scope(safe_path.as_ref()) {
        eprintln!("[asset] asset protocol not configured to allow the path: {path}");
        return resp.status(403).body(Vec::new().into()).map_err(Into::into);
    }

    // Separate block for easier error handling
    let mut file = match File::open(&safe_path).await {
        Ok(file) => file,
        Err(e) => {
            return if e.kind() == std::io::ErrorKind::NotFound {
                eprintln!("[asset] File does not exist at path: {path}");
                return resp.status(404).body(Vec::new().into()).map_err(Into::into);
            } else if e.kind() == std::io::ErrorKind::PermissionDenied {
                eprintln!("[asset] Missing OS permission to access path \"{path}\": {e}");
                return resp.status(403).body(Vec::new().into()).map_err(Into::into);
            } else {
                Err(e.into())
            };
        }
    };

    let len = file.metadata().await?.len();
    let (mime_type, read_bytes) = {
        // get file mime type
        let nbytes = len.min(8192);
        let mut magic_buf = Vec::with_capacity(nbytes as usize);
        (&mut file).take(nbytes).read_to_end(&mut magic_buf).await?;
        file.rewind().await?;
        (
            MimeType::parse(&magic_buf, &path),
            // return the `magic_bytes` if we read the whole file
            // to avoid reading it again later if this is not a range request
            if len < 8192 { Some(magic_buf) } else { None },
        )
    };

    resp = resp.header(CONTENT_TYPE, &mime_type);

    // handle 206 (partial range) http requests
    let response = if let Some(range_header) =
        request.headers().get("range").and_then(|r| r.to_str().ok())
    {
        resp = resp.header(ACCEPT_RANGES, "bytes");
        resp = resp.header(ACCESS_CONTROL_EXPOSE_HEADERS, "content-range");

        let not_satisfiable = || {
            Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(CONTENT_RANGE, format!("bytes */{len}"))
                .body(vec![].into())
                .map_err(Into::into)
        };

        // parse range header
        let ranges = if let Ok(ranges) = HttpRange::parse(range_header, len) {
            ranges
                .iter()
                // map the output to spec range <start-end>, example: 0-499
                .map(|r| (r.start, r.start + r.length - 1))
                .collect::<Vec<_>>()
        } else {
            return not_satisfiable();
        };

        /// The Maximum bytes we send in one range
        const MAX_LEN: u64 = 1000 * 1024;

        // single-part range header
        if ranges.len() == 1 {
            let &(start, mut end) = ranges.first().unwrap();

            // check if a range is not satisfiable
            //
            // this should be already taken care of by the range parsing library
            // but checking here again for extra assurance
            if start >= len || end >= len || end < start {
                return not_satisfiable();
            }

            // adjust end byte for MAX_LEN
            end = start + (end - start).min(len - start).min(MAX_LEN - 1);

            // calculate number of bytes needed to be read
            let nbytes = end + 1 - start;

            let buf = {
                let mut buf = Vec::with_capacity(nbytes as usize);
                file.seek(SeekFrom::Start(start)).await?;
                file.take(nbytes).read_to_end(&mut buf).await?;
                buf
            };

            resp = resp.header(CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
            resp = resp.header(CONTENT_LENGTH, end + 1 - start);
            resp = resp.status(StatusCode::PARTIAL_CONTENT);
            resp.body(buf.into())
        } else {
            let ranges = ranges
                .iter()
                .filter_map(|&(start, mut end)| {
                    // filter out unsatisfiable ranges
                    //
                    // this should be already taken care of by the range parsing library
                    // but checking here again for extra assurance
                    if start >= len || end >= len || end < start {
                        None
                    } else {
                        // adjust end byte for MAX_LEN
                        end = start + (end - start).min(len - start).min(MAX_LEN - 1);
                        Some((start, end))
                    }
                })
                .collect::<Vec<_>>();

            let boundary = random_boundary();
            let boundary_sep = format!("\r\n--{boundary}\r\n");
            let boundary_closer = format!("\r\n--{boundary}--\r\n");

            // `Builder::header` appends, we want to replace the file mime type set earlier
            if let Some(headers) = resp.headers_mut() {
                headers.insert(
                    CONTENT_TYPE,
                    HeaderValue::from_str(&format!("multipart/byteranges; boundary={boundary}"))?,
                );
            }

            let buf = {
                // multi-part range header
                let mut buf = Vec::new();

                for (start, end) in ranges {
                    // a new range is being written, write the range boundary
                    buf.write_all(boundary_sep.as_bytes()).await?;

                    // write the needed headers `Content-Type` and `Content-Range`
                    buf.write_all(format!("{CONTENT_TYPE}: {mime_type}\r\n").as_bytes())
                        .await?;
                    buf.write_all(
                        format!("{CONTENT_RANGE}: bytes {start}-{end}/{len}\r\n").as_bytes(),
                    )
                    .await?;

                    // write the separator to indicate the start of the range body
                    buf.write_all("\r\n".as_bytes()).await?;

                    // calculate number of bytes needed to be read
                    let nbytes = end + 1 - start;

                    buf.reserve(nbytes as usize);
                    file.seek(SeekFrom::Start(start)).await?;
                    (&mut file).take(nbytes).read_to_end(&mut buf).await?;
                }
                // all ranges have been written, write the closing boundary
                buf.write_all(boundary_closer.as_bytes()).await?;

                buf
            };

            resp = resp.status(StatusCode::PARTIAL_CONTENT);
            resp.body(buf.into())
        }
    } else if request.method() == Method::HEAD {
        // if the HEAD method is used, we should not return a body
        resp = resp.header(CONTENT_LENGTH, len);
        resp.body(Vec::new().into())
    } else {
        // avoid reading the file if we already read it
        // as part of mime type detection
        let buf = if let Some(b) = read_bytes {
            b
        } else {
            let mut local_buf = Vec::with_capacity(len as usize);
            file.read_to_end(&mut local_buf).await?;
            local_buf
        };
        resp = resp.header(CONTENT_LENGTH, len);
        resp.body(buf.into())
    };

    response.map_err(Into::into)
}

fn random_boundary() -> String {
    let mut x = [0_u8; 30];
    getrandom::fill(&mut x).expect("failed to get random bytes");
    (x[..])
        .iter()
        .map(|&x| format!("{x:x}"))
        .fold(String::new(), |mut a, x| {
            a.push_str(x.as_str());
            a
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const ORIGIN: &str = "tauri://localhost";

    /// A file in a folder of its own, deleted with the test.
    struct Fixture {
        dir: tempfile::TempDir,
        path: PathBuf,
    }

    fn fixture(name: &str, bytes: &[u8]) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        Fixture { dir, path }
    }

    impl Fixture {
        /// Asks as `convertFileSrc` does, with only this folder in scope.
        fn get(&self, path: &Path, method: &str, range: &str) -> Response<Cow<'static, [u8]>> {
            let path = path.to_string_lossy();
            let encoded = percent_encoding::percent_encode(
                path.as_bytes(),
                percent_encoding::NON_ALPHANUMERIC,
            );
            let mut request = Request::builder()
                .method(method)
                .uri(format!("asset://localhost/{encoded}"));
            if !range.is_empty() {
                request = request.header("range", range);
            }
            let root = self.dir.path().to_path_buf();
            tauri::async_runtime::block_on(get_response(
                request.body(Vec::new()).unwrap(),
                move |path| path.starts_with(&root),
                ORIGIN,
            ))
            .unwrap()
        }

        fn range(&self, range: &str) -> Response<Cow<'static, [u8]>> {
            self.get(&self.path, "GET", range)
        }
    }

    fn header(response: &Response<Cow<'static, [u8]>>, name: HeaderName) -> String {
        let all: Vec<_> = response.headers().get_all(&name).iter().collect();
        assert!(all.len() <= 1, "{name} twice");
        all.first()
            .map(|v| v.to_str().unwrap().to_string())
            .unwrap_or_default()
    }

    #[test]
    fn a_whole_file_comes_with_its_type() {
        let png = b"\x89PNG\r\n\x1a\n rest";
        let image = fixture("a b%20\u{e9}.png", png);
        let response = image.range("");
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(header(&response, CONTENT_TYPE), "image/png");
        assert_eq!(header(&response, CONTENT_LENGTH), png.len().to_string());
        assert_eq!(header(&response, ACCESS_CONTROL_ALLOW_ORIGIN), ORIGIN);
        assert_eq!(&response.body()[..], png);
        // Known from the bytes when the name doesn't say.
        let unnamed = fixture("noextension", png);
        assert_eq!(header(&unnamed.range(""), CONTENT_TYPE), "image/png");
        let svg = fixture("x.svg", b"<svg/>");
        assert_eq!(header(&svg.range(""), CONTENT_TYPE), "image/svg+xml");
        // Bigger than what's read to find the type.
        let big = fixture("big.txt", &[b'a'; 20_000]);
        assert_eq!(big.range("").body().len(), 20_000);
    }

    #[test]
    fn a_head_request_has_no_body() {
        let file = fixture("a.txt", b"hello");
        let response = file.get(&file.path, "HEAD", "");
        assert_eq!(header(&response, CONTENT_LENGTH), "5");
        assert!(response.body().is_empty());
    }

    #[test]
    fn a_range_is_part_of_the_file() {
        let bytes: Vec<u8> = (0..=255).collect();
        let file = fixture("a.mp4", &bytes);
        let response = file.range("bytes=10-19");
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(header(&response, CONTENT_RANGE), "bytes 10-19/256");
        assert_eq!(header(&response, CONTENT_LENGTH), "10");
        assert_eq!(header(&response, ACCEPT_RANGES), "bytes");
        assert_eq!(header(&response, CONTENT_TYPE), "video/mp4");
        assert_eq!(&response.body()[..], &bytes[10..20]);
        assert_eq!(&file.range("bytes=-6").body()[..], &bytes[250..]);
        assert_eq!(&file.range("bytes=250-").body()[..], &bytes[250..]);
        let response = file.range("bytes=300-");
        assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(header(&response, CONTENT_RANGE), "bytes */256");
    }

    #[test]
    fn one_range_is_at_most_a_thousand_kilobytes() {
        let file = fixture("a.bin", &vec![7; 1_500_000]);
        let response = file.range("bytes=0-");
        assert_eq!(response.body().len(), 1000 * 1024);
        assert_eq!(header(&response, CONTENT_RANGE), "bytes 0-1023999/1500000");
    }

    #[test]
    fn several_ranges_come_as_parts() {
        let file = fixture("a.bin", &[b'a'; 1000]);
        let response = file.range("bytes=0-9, 20-29");
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        let kind = header(&response, CONTENT_TYPE);
        let boundary = kind
            .strip_prefix("multipart/byteranges; boundary=")
            .unwrap();
        let end = format!("\r\n--{boundary}--\r\n");
        assert!(response.body().ends_with(end.as_bytes()));
        let text = String::from_utf8_lossy(response.body()).into_owned();
        assert!(text.contains("content-range: bytes 20-29/1000"), "{text}");
    }

    #[test]
    fn only_files_in_scope_are_served() {
        let file = fixture("a.txt", b"hello");
        let outside = fixture("secret.txt", b"secret");
        let dir = file.dir.path();
        let up = dir
            .join("..")
            .join(outside.dir.path().file_name().unwrap())
            .join("secret.txt");
        for path in [&outside.path, &up, &PathBuf::from("/etc/passwd")] {
            let response = file.get(path, "GET", "");
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path:?}");
            assert!(response.body().is_empty());
        }
        let missing = file.get(&dir.join("nope.txt"), "GET", "");
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn another_webview_gets_nothing() {
        let response = refusal();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert!(response.headers().is_empty());
        assert!(response.body().is_empty());
    }

    #[test]
    fn the_apps_origin_is_written_as_the_browser_does() {
        let origin = |url: &str| origin_of(&Url::parse(url).unwrap());
        assert_eq!(origin("http://localhost:1420/x"), "http://localhost:1420");
        assert_eq!(origin("https://a.example:443/"), "https://a.example");
    }
}

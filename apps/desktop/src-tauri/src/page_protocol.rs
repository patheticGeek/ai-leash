//! `project-page://`, which serves the project's HTML files and what they link
//! to, for the frame of a file's browser tab. What may be read is
//! `ai_leash_core::project_pages`' to say.

use crate::ipc_guard::MAIN;
use ai_leash_core::{
    app_context::AppContext,
    project_pages::{self, Found, ADD_SLASH_PAGE},
};
use std::path::Path;
use tauri::{
    http::{header::*, Request, Response, StatusCode},
    utils::mime_type::MimeType,
    Manager, Runtime, UriSchemeContext, UriSchemeResponder,
};

const HTML: &str = "text/html";

/// The handler for `register_asynchronous_uri_scheme_protocol(SCHEME, ...)`.
pub fn respond<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if ctx.webview_label() != MAIN {
        return responder.respond(response(StatusCode::FORBIDDEN, "", HTML, Vec::new()));
    }
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(get_response(&app.state::<AppContext>(), &request));
    });
}

fn get_response(ctx: &AppContext, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let host = request.uri().host().unwrap_or_default();
    let Some(site) = ctx.state.project_pages.site(host) else {
        return response(StatusCode::NOT_FOUND, "", HTML, Vec::new());
    };
    let origin = project_pages::origin(host);
    let path = percent_encoding::percent_decode_str(request.uri().path()).decode_utf8_lossy();
    let file = match site.find(&path) {
        Found::File(file) => file,
        Found::Folder => {
            return response(StatusCode::OK, &origin, HTML, ADD_SLASH_PAGE.into());
        }
        Found::Missing => {
            let page = project_pages::missing_page(&path);
            return response(StatusCode::NOT_FOUND, &origin, HTML, page);
        }
    };
    match std::fs::read(&file) {
        Ok(bytes) => {
            let mime = mime_type(&file, &bytes);
            let body = if mime == HTML {
                site.page(&file, &bytes)
            } else {
                bytes
            };
            // Said here, since the script in front of a page would push its own
            // `<meta charset>` past where browsers look for one.
            let is_utf8 = mime.starts_with("text/") && std::str::from_utf8(&body).is_ok();
            let charset = if is_utf8 { "; charset=utf-8" } else { "" };
            response(StatusCode::OK, &origin, &format!("{mime}{charset}"), body)
        }
        Err(e) => response(
            StatusCode::INTERNAL_SERVER_ERROR,
            &origin,
            "text/plain",
            e.to_string().into_bytes(),
        ),
    }
}

/// By extension for the types a browser won't run or show under another name,
/// otherwise as Tauri has it.
fn mime_type(file: &Path, bytes: &[u8]) -> String {
    let extension = file.extension().unwrap_or_default().to_string_lossy();
    match extension.to_ascii_lowercase().as_str() {
        "html" | "htm" => HTML.into(),
        "js" | "mjs" => "text/javascript".into(),
        "css" => "text/css".into(),
        "json" | "map" | "webmanifest" => "application/json".into(),
        "svg" => "image/svg+xml".into(),
        "wasm" => "application/wasm".into(),
        "txt" | "md" | "csv" => "text/plain".into(),
        _ => MimeType::parse(bytes, &file.to_string_lossy()),
    }
}

/// `origin` is empty for a request no page of ours made.
fn response(status: StatusCode, origin: &str, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    let mut response = Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime)
        // The file as it is now, on every load.
        .header(CACHE_CONTROL, "no-store");
    if !origin.is_empty() {
        response = response
            .header(
                CONTENT_SECURITY_POLICY,
                project_pages::content_security_policy(origin),
            )
            // Some engines treat a custom scheme's fonts, modules and
            // `fetch`es as cross-origin even from the same page.
            .header(ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    }
    response.body(body).unwrap_or_default()
}

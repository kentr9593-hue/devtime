//! The bundled web app, served to browsers that open the server's address.

use super::*;

#[derive(rust_embed::Embed)]
#[folder = "../web/dist"]
#[allow_missing = true]
struct WebAssets;

// ---------- web UI ----------
pub(crate) async fn static_files(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return not_found().into_response();
    }
    let file = if path.is_empty() { "index.html" } else { path };
    let (asset, name) = match WebAssets::get(file) {
        Some(a) => (a, file),
        None => match WebAssets::get("index.html") {
            Some(a) => (a, "index.html"),
            None => return (StatusCode::OK, "Devtime server is running. (Web UI not bundled in this build.)").into_response(),
        },
    };
    let mime = mime_guess::from_path(name).first_or_octet_stream();
    ([(header::CONTENT_TYPE, mime.as_ref().to_string())], asset.data.into_owned()).into_response()
}

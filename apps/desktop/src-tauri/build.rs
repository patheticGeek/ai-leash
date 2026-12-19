fn main() {
    // Read via `option_env!` in `lib.rs` to badge a CI PR build's window
    // title — Cargo doesn't otherwise know to rebuild when only an env var
    // (not any source file) changes.
    println!("cargo:rerun-if-env-changed=AI_LEASH_BUILD_CHANNEL");
    // AI Leash's own ACP adapters, bundled by `scripts/bundle-adapters.mjs`
    // (`beforeBuildCommand`, so every `tauri build` ships fresh ones) and
    // shipped as resources (`tauri.conf.json`). Gitignored, so a fresh
    // checkout has no folder, which Tauri's resource copy needs; debug
    // builds don't use it (`backend/builtin.rs`).
    let adapters = std::path::Path::new("resources/adapters");
    std::fs::create_dir_all(adapters).expect("create resources/adapters");
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        for file in ["acp-claude.js", "acp-copilot.js"] {
            if !adapters.join(file).is_file() {
                println!(
                    "cargo:warning=resources/adapters/{file} is missing: run `pnpm --filter @ai-leash/desktop bundle:adapters` (tauri build does) or the built-in agents won't start"
                );
            }
        }
    }
    tauri_build::build()
}

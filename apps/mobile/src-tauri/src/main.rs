// The phone app is a library Android loads (`lib.rs`). This binary only lets
// `cargo check` and `cargo clippy` run on the development machine.
fn main() {
    ai_leash_mobile_lib::run()
}

//! Keeps the frontend's copy of the shapes in step: `threadEvents.ts`, of the
//! events the window gets, and the host API's `host.ts` and `hostLocal.ts`,
//! which are the registry's.

use crate::envelope::{FromHost, HostError};
use crate::host::{Access, Method, Topic};
use crate::registry::*;
use crate::thread_events::*;
use crate::{prompts, usage};
use std::any::type_name;
use std::collections::{BTreeMap, BTreeSet};
use ts_rs::{Config, TypeVisitor, TS};

/// Where the generated types live, from this crate's root: the
/// `@ai-leash/core` package's `types/generated/`.
const GENERATED: &str = "../../packages/core/src/types/generated";

/// Every type the frontend reads, in the order they're written.
fn declarations() -> Vec<String> {
    let cfg = Config::new().with_large_int("number");
    let decl = |d: String, docs: Option<String>| format!("{}export {d}", docs.unwrap_or_default());
    vec![
        decl(ToolCallEvent::decl(&cfg), ToolCallEvent::docs()),
        decl(ToolCallUpdateEvent::decl(&cfg), ToolCallUpdateEvent::docs()),
        decl(ToolResultEvent::decl(&cfg), ToolResultEvent::docs()),
        decl(ToolOutputEvent::decl(&cfg), ToolOutputEvent::docs()),
        decl(PlanEvent::decl(&cfg), PlanEvent::docs()),
        decl(CompactionEvent::decl(&cfg), CompactionEvent::docs()),
        decl(AgentSwitchEvent::decl(&cfg), AgentSwitchEvent::docs()),
        decl(AgentSide::decl(&cfg), AgentSide::docs()),
        decl(Handoff::decl(&cfg), Handoff::docs()),
        decl(Plan::decl(&cfg), Plan::docs()),
        decl(PlanItem::decl(&cfg), PlanItem::docs()),
        decl(PlanItemStatus::decl(&cfg), PlanItemStatus::docs()),
        decl(PlanApproval::decl(&cfg), PlanApproval::docs()),
        decl(usage::ContextUsage::decl(&cfg), usage::ContextUsage::docs()),
        decl(usage::UsageCost::decl(&cfg), usage::UsageCost::docs()),
        decl(usage::TokenCounts::decl(&cfg), usage::TokenCounts::docs()),
        decl(usage::UsageAmount::decl(&cfg), usage::UsageAmount::docs()),
        decl(usage::TurnReport::decl(&cfg), usage::TurnReport::docs()),
        decl(usage::TurnModel::decl(&cfg), usage::TurnModel::docs()),
        decl(usage::UsageTotals::decl(&cfg), usage::UsageTotals::docs()),
        decl(usage::OwnerUsage::decl(&cfg), usage::OwnerUsage::docs()),
        decl(usage::SpendRow::decl(&cfg), usage::SpendRow::docs()),
        decl(
            usage::QuotaSnapshot::decl(&cfg),
            usage::QuotaSnapshot::docs(),
        ),
        decl(
            usage::QuotaPoolView::decl(&cfg),
            usage::QuotaPoolView::docs(),
        ),
        decl(
            usage::QuotaMeterView::decl(&cfg),
            usage::QuotaMeterView::docs(),
        ),
        decl(
            usage::RateLimitResume::decl(&cfg),
            usage::RateLimitResume::docs(),
        ),
        decl(
            prompts::PermissionRequest::decl(&cfg),
            prompts::PermissionRequest::docs(),
        ),
        decl(
            prompts::PermissionKind::decl(&cfg),
            prompts::PermissionKind::docs(),
        ),
        decl(
            prompts::ElicitationRequest::decl(&cfg),
            prompts::ElicitationRequest::docs(),
        ),
    ]
}

/// A file of types, which can use those of the files before it.
struct File<'a> {
    name: &'static str,
    before: &'a [&'a File<'a>],
    /// By the type's name, its Rust type and what's written of it.
    types: BTreeMap<String, (&'static str, String)>,
    /// The types it uses of another file.
    imports: BTreeMap<&'static str, BTreeSet<String>>,
}

impl<'a> File<'a> {
    fn new(name: &'static str, before: &'a [&'a File<'a>]) -> Self {
        Self {
            name,
            before,
            types: BTreeMap::new(),
            imports: BTreeMap::new(),
        }
    }

    /// `T`, and every type in it.
    fn add<T: TS + 'static + ?Sized>(&mut self) {
        let cfg = config();
        let name = T::ident(&cfg);
        let is_same = |rust: &str| {
            assert_eq!(rust, type_name::<T>(), "two types are named {name}");
        };
        if let Some(file) = self.before.iter().find(|f| f.types.contains_key(&name)) {
            is_same(file.types[&name].0);
            self.imports.entry(file.name).or_default().insert(name);
            return;
        }
        if let Some((rust, _)) = self.types.get(&name) {
            return is_same(rust);
        }
        let written = declaration::<T>();
        self.types.insert(name, (type_name::<T>(), written));
        T::visit_dependencies(self);
    }

    fn written(&self, rest: &str) -> String {
        let imports = self.imports.iter().map(|(file, names)| {
            let names = Vec::from_iter(names.iter().map(String::as_str)).join(", ");
            format!("import type {{ {names} }} from \"./{file}\";\n")
        });
        let blank = (!self.imports.is_empty()).then(|| "\n".to_string());
        let types = self.types.values().map(|(_, written)| written.as_str());
        let types = Vec::from_iter(types).join("\n\n");
        format!(
            "{HEADER}{}{types}\n\n{rest}",
            String::from_iter(imports.chain(blank))
        )
    }
}

impl TypeVisitor for File<'_> {
    fn visit<T: TS + 'static + ?Sized>(&mut self) {
        // One without a file of its own (a string, a list) is written where
        // it's used.
        if T::output_path().is_some() {
            self.add::<T>();
        } else {
            T::visit_generics(self);
        }
    }
}

pub fn config() -> Config {
    Config::new().with_large_int("number")
}

fn declaration<T: TS + ?Sized>() -> String {
    let docs = T::docs().unwrap_or_default();
    format!("{docs}export {}", T::decl(&config()))
}

/// A line of `HostMethods` or `HostTopics`, with its comment.
fn entry(doc: &str, name: &str, parts: &[(&str, String)]) -> String {
    let doc = doc.lines().map(|line| format!("   *{line}\n"));
    let parts = parts.iter().map(|(part, ts)| format!("{part}: {ts}"));
    format!(
        "  /**\n{}   */\n  \"{name}\": {{ {} }};\n",
        String::from_iter(doc),
        Vec::from_iter(parts).join("; ")
    )
}

/// The registry's part of `file`: the methods and topics for the window alone
/// (`is_local`), or for everyone.
fn host_api(file: &mut File, is_local: bool) -> String {
    let cfg = config();
    let (mut methods, mut access, mut topics) = (String::new(), String::new(), String::new());
    macro_rules! add_methods {
        ($($method:ident)*) => {$(
            if ($method::ACCESS == Access::Local) == is_local {
                type Params = <$method as Method>::Params;
                type Answer = <$method as Method>::Result;
                file.add::<Params>();
                file.add::<Answer>();
                let parts = [("params", Params::name(&cfg)), ("result", Answer::name(&cfg))];
                methods += &entry($method::DOC, $method::NAME, &parts);
                let needs = serde_json::to_string(&$method::ACCESS).unwrap();
                access += &format!("  \"{}\": {needs},\n", $method::NAME);
            }
        )*};
    }
    for_each_method!(add_methods);
    macro_rules! add_topics {
        ($($topic:ident)*) => {$(
            if ($topic::ACCESS == Access::Local) == is_local {
                type Params = <$topic as Topic>::Params;
                type State = <$topic as Topic>::State;
                type Event = <$topic as Topic>::Event;
                file.add::<Params>();
                file.add::<State>();
                file.add::<Event>();
                let parts = [
                    ("params", Params::name(&cfg)),
                    ("state", State::name(&cfg)),
                    ("event", Event::name(&cfg)),
                ];
                topics += &entry($topic::DOC, $topic::NAME, &parts);
            }
        )*};
    }
    for_each_topic!(add_topics);
    if is_local {
        return format!(
            "export type HostLocalMethods = {{\n{methods}}};\n\n\
             export type HostLocalTopics = {{\n{topics}}};\n"
        );
    }
    format!(
        "export type HostMethods = {{\n{methods}}};\n\n\
         export type HostTopics = {{\n{topics}}};\n\n\
         /** What a caller has to be allowed for each method. */\n\
         export const METHOD_ACCESS = {{\n{access}}} as const;\n"
    )
}

const HEADER: &str = "// Generated from the Rust shapes in `crates/protocol` by its\n\
     // `generated_types_are_current` test.\n\
     // Don't edit: change the Rust and run\n\
     // `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.\n\n";

fn generated() -> [(&'static str, String); 3] {
    let events = format!("{HEADER}{}\n", declarations().join("\n\n"));
    let mut shared = File::new("host.ts", &[]);
    shared.add::<FromHost>();
    shared.add::<HostError>();
    let shared_api = host_api(&mut shared, false);
    let before = [&shared];
    let mut local = File::new("hostLocal.ts", &before);
    let local_api = host_api(&mut local, true);
    [
        ("threadEvents.ts", events),
        ("host.ts", shared.written(&shared_api)),
        ("hostLocal.ts", local.written(&local_api)),
    ]
}

/// Every type that's for more than the window, as it's written: the host API's,
/// and those of the events, which have the prompts.
pub fn shared_types() -> Vec<String> {
    let mut shared = File::new("host.ts", &[]);
    shared.add::<FromHost>();
    shared.add::<HostError>();
    host_api(&mut shared, false);
    let types = shared.types.into_values().map(|(_, written)| written);
    types.chain(declarations()).collect()
}

/// The frontend's copy matches the Rust shapes.
#[test]
fn generated_types_are_current() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GENERATED);
    for (name, want) in generated() {
        let path = folder.join(name);
        if std::env::var_os("UPDATE_TS_TYPES").is_some() {
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(&path, &want).unwrap();
            continue;
        }
        let have = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(
            have == want,
            "{name} is out of date: run `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`"
        );
    }
}

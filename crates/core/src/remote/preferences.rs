//! This computer's preferences on a phone (`ai_leash_protocol::preferences`):
//! the `preferences.…` methods. They're `HostPreferences`, in the protocol's
//! shape.

use super::compose::{self, failed, Outcome};
use super::rpc::{read, write, Access, Answer};
use super::SendToPhones;
use crate::app_context::AppContext;
use crate::preferences::{self, HostPreferences};
use crate::state::blocking;
use crate::tools::PermissionLevel;
use ai_leash_protocol::preferences::{
    PreferencesResult, PreferencesSetParams, SendsToPhones, ThreadDefaults, ThreadDefaultsPatch,
};
use ai_leash_protocol::rpc::method;
use futures_util::future::BoxFuture;
use serde_json::{json, Map, Value};

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    Some(match name {
        method::PREFERENCES_GET => (Access::Read, Box::pin(get(ctx))),
        method::PREFERENCES_SET => (Access::ReadWrite, Box::pin(set(ctx, params))),
        _ => return None,
    })
}

async fn get(ctx: AppContext) -> Answer {
    let now = preferences::get_host_preferences(&ctx);
    write(result(now, ctx.state.remote.sends()))
}

async fn set(ctx: AppContext, params: Value) -> Answer {
    let patch = patch(read(params)?)?;
    let state = ctx.state.clone();
    let set = blocking(move || preferences::set_host_preferences(&ctx, patch));
    let now = set.await.map_err(failed)?;
    write(result(now, state.remote.sends()))
}

fn result(now: HostPreferences, sends: SendToPhones) -> PreferencesResult {
    let defaults = |role| {
        let permission = PermissionLevel::parse(now.default_permission(role));
        ThreadDefaults {
            agent: now.default_backend(role).into(),
            model: now.default_model(role).into(),
            effort: now.default_effort(role).into(),
            mode: now.default_agent_mode(role).into(),
            permission: compose::phone_level(permission.unwrap_or_default()),
        }
    };
    PreferencesResult {
        side_threads: defaults("side"),
        project_threads: defaults("project"),
        task_threads: defaults("task"),
        auto_resume_on_limit: now.auto_resume_on_limit,
        ide_command: now.ide_command,
        watcher_exclude: now.watcher_exclude,
        onboarding_done: now.onboarding_done,
        sends: Some(SendsToPhones {
            finished: sends.finished,
            failed: sends.failed,
            usage_limit: sends.usage_limit,
            prompts: sends.prompts,
        }),
    }
}

/// As `HostPreferences` names its fields.
fn patch(params: PreferencesSetParams) -> Outcome<Value> {
    let mut patch = Map::new();
    let mut put = |key: &str, value: Option<Value>| {
        if let Some(value) = value {
            patch.insert(key.into(), value);
        }
    };
    for (role, defaults) in [
        ("side", params.side_threads),
        ("project", params.project_threads),
        ("task", params.task_threads),
    ] {
        let ThreadDefaultsPatch {
            agent,
            model,
            effort,
            mode,
            permission,
        } = defaults.unwrap_or_default();
        let level = permission.map(compose::level).transpose()?;
        for (what, value) in [
            ("Backend", agent),
            ("Model", model),
            ("Effort", effort),
            ("AgentMode", mode),
            ("Permission", level.map(|level| level.id().into())),
        ] {
            let key = format!("{role}ThreadDefault{what}");
            put(&key, value.map(Value::String));
        }
    }
    put(
        "autoResumeOnLimit",
        params.auto_resume_on_limit.map(Value::Bool),
    );
    put("ideCommand", params.ide_command.map(Value::String));
    put("watcherExclude", params.watcher_exclude.map(|v| json!(v)));
    put("onboardingDone", params.onboarding_done.map(Value::Bool));
    Ok(Value::Object(patch))
}

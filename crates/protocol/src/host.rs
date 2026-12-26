//! How the host API is declared: what the desktop window asks of the backend,
//! and what phones will. `registry.rs` lists every method and topic once, with
//! the macros here. From that list come the router (`ai-leash-core`'s `host`),
//! the TypeScript types (`generated.rs`) and the tests' walk over all of them.
//!
//! What a caller and the host send each other is in `envelope.rs`.

use serde::{de::DeserializeOwned, Deserialize, Serialize};

/// What a caller has to be allowed. Each includes those before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Access {
    /// Looks, and answers what an agent asks: permissions and questions. Every
    /// paired phone may. Changes nothing else.
    Read,
    /// Everything else a phone can do.
    ReadWrite,
    /// Only the desktop's own window. Nobody else hears that it exists, so it
    /// may change as it likes.
    Local,
}

/// Something a caller can ask for. A marker type per line of `methods!`.
pub trait Method: Send + Sync + 'static {
    /// `<group>.<what>`; the group is what it acts on.
    const NAME: &'static str;
    const ACCESS: Access;
    const DOC: &'static str;
    /// An object, always, so that it can get more fields. So is `Result`.
    type Params: Serialize + DeserializeOwned + Send + 'static;
    type Result: Serialize + DeserializeOwned + Send + 'static;
}

/// Something a caller can follow: how it is, then what happens to it. A
/// marker type per line of `topics!`.
pub trait Topic: Send + Sync + 'static {
    const NAME: &'static str;
    const ACCESS: Access;
    const DOC: &'static str;
    type Params: Serialize + DeserializeOwned + Send + Sync + 'static;
    /// All of it. Comes first, and whenever the host starts over: it replaces
    /// what the caller had.
    type State: Serialize + DeserializeOwned + Send + 'static;
    /// Applies on top of that.
    type Event: Serialize + DeserializeOwned + Clone + Send + 'static;
}

/// Where there's nothing to say, either way.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Empty {}

/// Declares the methods, and `for_each_method!`, which gives another macro
/// the list of their marker types. The `$` stands for itself in that second
/// macro.
macro_rules! methods {
    ($d:tt $(
        $(#[doc = $doc:literal])+
        $name:literal $marker:ident($params:ty) -> $result:ty, $access:ident;
    )*) => {
        $(
            $(#[doc = $doc])+
            pub struct $marker;
            impl $crate::host::Method for $marker {
                const NAME: &'static str = $name;
                const ACCESS: $crate::host::Access = $crate::host::Access::$access;
                const DOC: &'static str = concat!($($doc, "\n"),+);
                type Params = $params;
                type Result = $result;
            }
        )*
        /// Calls a macro with the marker type of every method. They have to be
        /// in scope: `use ai_leash_protocol::registry::*`.
        #[macro_export]
        macro_rules! for_each_method {
            ($d callback:ident) => { $d callback! { $($marker)* } };
        }
    };
}

/// `methods!`, for topics: `(params) -> state, event`.
macro_rules! topics {
    ($d:tt $(
        $(#[doc = $doc:literal])+
        $name:literal $marker:ident($params:ty) -> $state:ty, $event:ty, $access:ident;
    )*) => {
        $(
            $(#[doc = $doc])+
            pub struct $marker;
            impl $crate::host::Topic for $marker {
                const NAME: &'static str = $name;
                const ACCESS: $crate::host::Access = $crate::host::Access::$access;
                const DOC: &'static str = concat!($($doc, "\n"),+);
                type Params = $params;
                type State = $state;
                type Event = $event;
            }
        )*
        /// Calls a macro with the marker type of every topic.
        #[macro_export]
        macro_rules! for_each_topic {
            ($d callback:ident) => { $d callback! { $($marker)* } };
        }
    };
}

//! Files a client sends to go with a message. One that's on the computer
//! already doesn't need this.

use crate::transcript::Attachment;
use serde::{Deserialize, Serialize};

/// A file comes in pieces, one after the other, since a message only holds so
/// much.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct StartUploadParams {
    pub name: String,
    /// All of it, in bytes.
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StartedUpload {
    pub upload_id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UploadPieceParams {
    pub upload_id: String,
    /// How many bytes came before it. A piece that's there already is fine: an
    /// answer can get lost.
    pub offset: u64,
    /// In base64, with its padding.
    pub data: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UploadParams {
    pub upload_id: String,
}

/// It's on the computer now, for `SendParams.attachments`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UploadedFile {
    pub attachment: Attachment,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DiscardUploadParams {
    /// An upload's that's called off, or that of an attachment that won't be
    /// sent.
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
pub struct AttachmentBytesParams {
    /// An image attachment's, in a thread or a draft.
    pub id: String,
    /// Where the piece begins. Left out: at the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
}

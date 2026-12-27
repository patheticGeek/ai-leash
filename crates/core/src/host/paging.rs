//! How much goes in one answer. Only a phone has a limit: a message to it can
//! only be so long (`remote`).

use super::{Answer, Caller};
use crate::remote::MAX_MESSAGE_BYTES;
use ai_leash_protocol::envelope::HostError;
use serde::Serialize;

/// The most a phone gets in one go. Half a message, so there's always room for
/// what goes around it.
pub const MAX_BYTES: usize = MAX_MESSAGE_BYTES / 2;

impl Caller {
    pub fn max_bytes(&self) -> usize {
        match self {
            Self::Window => usize::MAX,
            Self::Phone { .. } => MAX_BYTES,
        }
    }
}

/// Bytes it takes in a message.
pub fn size(value: &impl Serialize) -> usize {
    serde_json::to_string(value).map_or(0, |json| json.len())
}

/// What it takes of `most` bytes: nothing where there's no limit.
pub fn cost(most: usize, value: &impl Serialize) -> usize {
    match most {
        usize::MAX => 0,
        _ => size(value),
    }
}

/// As many of `items` as go in an answer to `caller`, at least one if there is
/// one, and whether there are more.
pub fn page<T: Serialize>(caller: &Caller, items: impl Iterator<Item = T>) -> (Vec<T>, bool) {
    let most = caller.max_bytes();
    if most == usize::MAX {
        return (items.collect(), false);
    }
    let mut taken = Vec::new();
    let mut bytes = 0;
    for item in items {
        bytes += size(&item);
        if bytes > most && !taken.is_empty() {
            return (taken, true);
        }
        taken.push(item);
    }
    (taken, false)
}

/// The cursor of a list that's paged by place: how many came before. None of it
/// left out is 0.
pub fn read_cursor(cursor: Option<&str>) -> Answer<usize> {
    let read = cursor.map(str::parse).transpose();
    read.map(Option::unwrap_or_default)
        .map_err(|_| HostError::invalid_params("That's no cursor of this list."))
}

/// `text` with no more than `most` bytes of it, as it's written in JSON, where
/// a character can take more. Whether anything was left out.
pub fn cut_written(text: &mut String, most: usize) -> bool {
    let whole = text.len();
    while !text.is_empty() && cost(most, text) > most {
        text.truncate(text.floor_char_boundary(text.len() / 2));
    }
    text.len() < whole
}

/// `text` without what's over `most` bytes. Whether anything was.
pub fn cut(text: &mut String, most: usize) -> bool {
    let is_long = text.len() > most;
    if is_long {
        text.truncate(text.floor_char_boundary(most));
    }
    is_long
}

/// `items`, in order, in the lots that each go in a message of no more than
/// `most` bytes: at least one item in each.
pub fn lots<T: Serialize>(most: usize, items: Vec<T>) -> Vec<Vec<T>> {
    let mut lots = Vec::<Vec<T>>::new();
    let mut bytes = 0;
    for item in items {
        let takes = cost(most, &item);
        match lots.last_mut() {
            Some(lot) if takes <= most.saturating_sub(bytes) => {
                bytes += takes;
                lot.push(item);
            }
            _ => {
                bytes = takes;
                lots.push(vec![item]);
            }
        }
    }
    lots
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lots_are_as_full_as_they_may_be_and_in_order() {
        // Each takes 5 bytes: three letters and their quotes.
        let items = vec!["aaa", "bbb", "ccc", "ddd", "eee"];
        let lots_of = |most| lots(most, items.clone());
        assert_eq!(
            lots_of(10),
            [vec!["aaa", "bbb"], vec!["ccc", "ddd"], vec!["eee"]]
        );
        // One that's too long alone still goes.
        assert_eq!(lots_of(1).concat(), items);
        assert_eq!(lots_of(1).len(), 5);
        assert_eq!(lots_of(usize::MAX), std::slice::from_ref(&items));
        assert!(lots::<String>(10, Vec::new()).is_empty());
    }
}

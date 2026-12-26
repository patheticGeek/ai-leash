//! How much goes in one answer. Only a phone has a limit: a message to it can
//! only be so long (`remote`).

use super::Caller;
use crate::remote::MAX_MESSAGE_BYTES;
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

/// `items`, in order, in the lots that each go in a message of no more than
/// `most` bytes: at least one item in each.
pub fn lots<T: Serialize>(most: usize, items: Vec<T>) -> Vec<Vec<T>> {
    let mut lots = Vec::<Vec<T>>::new();
    let mut bytes = 0;
    for item in items {
        let takes = if most == usize::MAX { 0 } else { size(&item) };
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

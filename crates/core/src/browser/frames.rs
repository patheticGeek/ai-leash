//! A tab's picture on its way to whoever shows it. Only the newest is kept: a
//! view that draws slower than the page changes misses the ones in between,
//! and is never behind.

use std::sync::Arc;
use tokio::sync::watch;

/// The page as it was at one moment.
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    /// Counts up from 1, over the tab's life.
    pub number: u32,
    /// The picture's pixels per CSS pixel of the page.
    pub scale: f32,
    pub jpeg: Vec<u8>,
}

impl Frame {
    /// What a view is sent: the number and the scale, four bytes each and
    /// little-endian, then the JPEG.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(8 + self.jpeg.len());
        bytes.extend(self.number.to_le_bytes());
        bytes.extend(self.scale.to_le_bytes());
        bytes.extend(&self.jpeg);
        bytes
    }
}

/// Where one tab's frames come in. Dropped when the tab closes or goes off
/// screen, which ends the wait of everyone who asked for the next.
#[derive(Debug)]
pub struct Frames {
    latest: watch::Sender<Option<Arc<Frame>>>,
}

impl Default for Frames {
    fn default() -> Self {
        let latest = watch::Sender::new(None);
        Self { latest }
    }
}

impl Frames {
    /// The same picture and count, with nobody waiting.
    pub fn renewed(&self) -> Self {
        let latest = self.latest.borrow().clone();
        Self {
            latest: watch::Sender::new(latest),
        }
    }

    pub fn put(&self, scale: f32, jpeg: Vec<u8>) {
        self.latest.send_modify(|latest| {
            let number = latest.as_ref().map_or(1, |frame| frame.number + 1);
            *latest = Some(Arc::new(Frame {
                number,
                scale,
                jpeg,
            }));
        });
    }

    pub fn follow(&self) -> Follower {
        Follower(self.latest.subscribe())
    }
}

pub struct Follower(watch::Receiver<Option<Arc<Frame>>>);

impl Follower {
    /// The newest frame once there's one after `seen` (0: any), or `None` when
    /// no more will come.
    pub async fn after(mut self, seen: u32) -> Option<Arc<Frame>> {
        let is_new = |frame: &Option<Arc<Frame>>| frame.as_ref().is_some_and(|f| f.number > seen);
        self.0.wait_for(is_new).await.ok()?.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn a_slow_view_gets_the_newest_and_skips_the_rest() {
        let frames = Frames::default();
        for n in 1..=3 {
            frames.put(1.0, vec![n]);
        }
        let first = frames.follow().after(0).await.unwrap();
        assert_eq!((first.number, first.jpeg.as_slice()), (3, &[3][..]));
        frames.put(1.0, vec![4]);
        frames.put(1.0, vec![5]);
        assert_eq!(frames.follow().after(first.number).await.unwrap().number, 5);
    }

    #[tokio::test]
    async fn a_view_thats_up_to_date_waits_for_the_next() {
        let frames = Frames::default();
        frames.put(1.0, vec![1]);
        let next = tokio::spawn(frames.follow().after(1));
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!next.is_finished());
        frames.put(1.0, vec![2]);
        assert_eq!(next.await.unwrap().unwrap().number, 2);
    }

    #[tokio::test]
    async fn a_closed_tab_has_no_next_frame() {
        let frames = Frames::default();
        frames.put(1.0, vec![1]);
        let next = frames.follow().after(1);
        drop(frames);
        assert_eq!(next.await, None);
    }

    #[test]
    fn the_number_and_the_scale_come_before_the_picture() {
        let frame = Frame {
            number: 258,
            scale: 1.5,
            jpeg: vec![0xff, 0xd8],
        };
        let expected = [2, 1, 0, 0, 0, 0, 0xc0, 0x3f, 0xff, 0xd8];
        assert_eq!(frame.to_bytes(), expected);
    }
}

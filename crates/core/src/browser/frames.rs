//! A tab's picture on its way to whoever shows it. Only the newest is kept: a
//! view that draws slower than the page changes misses the ones in between,
//! and is never behind.

use image::{ImageFormat, ImageReader};
use std::{future::Future, io::Cursor, sync::Arc};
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

/// Whether a picture has this many pixels, give or take the part of one that
/// `size` may end in.
fn is_sized(jpeg: &[u8], size: [f64; 2]) -> bool {
    let picture = ImageReader::with_format(Cursor::new(jpeg), ImageFormat::Jpeg);
    picture.into_dimensions().is_ok_and(|(width, height)| {
        let [across, down] = size;
        (f64::from(width) - across).abs() < 1.0 && (f64::from(height) - down).abs() < 1.0
    })
}

/// Where one tab's frames come in. Dropped when the tab closes or goes off
/// screen, which ends the wait of everyone who asked for the next.
#[derive(Debug)]
pub struct Frames {
    latest: watch::Sender<Option<Arc<Frame>>>,
    /// The pixels of the whole page. The first pictures after a change of size
    /// may have fewer.
    size: [f64; 2],
    /// One with all of them is there.
    is_whole: watch::Sender<bool>,
}

impl Default for Frames {
    fn default() -> Self {
        Self {
            latest: watch::Sender::new(None),
            size: [0.0; 2],
            is_whole: watch::Sender::new(false),
        }
    }
}

impl Frames {
    /// The same picture and count, with nobody waiting.
    pub fn renewed(&self) -> Self {
        let latest = self.latest.borrow().clone();
        Self {
            latest: watch::Sender::new(latest),
            ..Self::default()
        }
    }

    /// From now on the page has this many pixels.
    pub fn expect(&mut self, size: [f64; 2]) {
        self.size = size;
        self.is_whole = watch::Sender::new(false);
    }

    /// Waits for a picture of the whole page since the last `expect`. Also over
    /// when there's another.
    pub fn whole(&self) -> impl Future<Output = ()> {
        let mut is_whole = self.is_whole.subscribe();
        async move {
            let _ = is_whole.wait_for(|is_whole| *is_whole).await;
        }
    }

    pub fn put(&self, scale: f32, jpeg: Vec<u8>) {
        if is_sized(&jpeg, self.size) {
            self.is_whole.send_replace(true);
        } else if *self.is_whole.borrow() {
            // Late: from before the page had its size.
            return;
        }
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

    fn jpeg(width: u32, height: u32) -> Vec<u8> {
        let mut jpeg = Cursor::new(Vec::new());
        let picture = image::RgbImage::new(width, height);
        picture.write_to(&mut jpeg, ImageFormat::Jpeg).unwrap();
        jpeg.into_inner()
    }

    #[tokio::test]
    async fn a_picture_of_part_of_the_page_never_replaces_the_whole() {
        let mut frames = Frames::default();
        let number = |frames: &Frames| frames.latest.borrow().as_ref().unwrap().number;
        frames.expect([15.0, 10.5]);
        let whole = tokio::spawn(frames.whole());
        frames.put(1.5, jpeg(12, 10));
        assert_eq!(number(&frames), 1);
        assert!(!*frames.is_whole.borrow());
        frames.put(1.5, jpeg(15, 11));
        whole.await.unwrap();
        frames.put(1.5, jpeg(12, 10));
        assert_eq!(number(&frames), 2);
        frames.put(1.5, jpeg(15, 10));
        assert_eq!(number(&frames), 3);

        // In its next size it starts over.
        frames.expect([30.0, 10.0]);
        let whole = tokio::spawn(frames.whole());
        frames.put(1.5, jpeg(15, 10));
        assert_eq!(number(&frames), 4);
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!whole.is_finished());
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

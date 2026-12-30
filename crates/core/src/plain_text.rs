//! Markdown as the text it says, for where it isn't drawn: a phone's
//! notification.

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

/// Fences a thread draws as something else than their text: it has no word for
/// them, so they're left out.
const DRAWN: [&str; 3] = ["ui", "html", "htm"];

/// `markdown` without its marks: what's in fences and code as it is (but for
/// `DRAWN` ones), links and images as their text, a line per block and list
/// item. Cut to at most
/// `max_units` UTF-16 code units, which is how Java counts a length.
pub(crate) fn of_markdown(markdown: &str, max_units: usize) -> String {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES;
    let mut text = String::new();
    // The number of the next item of each list that's open, if it's numbered.
    let mut lists: Vec<Option<u64>> = Vec::new();
    let mut is_drawn = false;
    for event in Parser::new_ext(markdown, options) {
        match event {
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) if drawn(&info) => {
                end_line(&mut text);
                is_drawn = true;
            }
            Event::End(TagEnd::CodeBlock) if is_drawn => is_drawn = false,
            _ if is_drawn => {}
            // HTML too: a thread shows it as it was written.
            Event::Text(part) | Event::Code(part) | Event::Html(part) | Event::InlineHtml(part) => {
                text.push_str(&part)
            }
            Event::SoftBreak | Event::HardBreak => end_line(&mut text),
            Event::TaskListMarker(is_done) => text.push_str(if is_done { "[x] " } else { "[ ] " }),
            // These can follow an item's text directly.
            Event::Start(Tag::List(first)) => {
                end_line(&mut text);
                lists.push(first);
            }
            Event::Start(Tag::CodeBlock(_) | Tag::Table(_)) => end_line(&mut text),
            Event::End(TagEnd::List(_)) => {
                lists.pop();
            }
            Event::Start(Tag::Item) => {
                end_line(&mut text);
                match lists.last_mut() {
                    Some(Some(number)) => {
                        text.push_str(&format!("{number}. "));
                        *number += 1;
                    }
                    _ => text.push_str("• "),
                }
            }
            Event::End(TagEnd::TableCell) => text.push_str("  "),
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::CodeBlock
                | TagEnd::Item
                | TagEnd::HtmlBlock
                | TagEnd::TableHead
                | TagEnd::TableRow,
            ) => end_line(&mut text),
            _ => {}
        }
    }
    cut(text.trim(), max_units)
}

fn drawn(info: &str) -> bool {
    let language = info.split_whitespace().next().unwrap_or_default();
    DRAWN.iter().any(|d| language.eq_ignore_ascii_case(d))
}

fn end_line(text: &mut String) {
    text.truncate(text.trim_end().len());
    if !text.is_empty() {
        text.push('\n');
    }
}

fn cut(text: &str, max_units: usize) -> String {
    if text.encode_utf16().count() <= max_units {
        return text.to_string();
    }
    // Room for the "…".
    let mut units = 1;
    let kept: String = text
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= max_units
        })
        .collect();
    format!("{}…", kept.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plain(markdown: &str) -> String {
        of_markdown(markdown, 1000)
    }

    #[test]
    fn keeps_what_is_said_without_the_marks() {
        let markdown = "## Done\n\nThe **total** is in `total()`, see [the docs](https://x.y) \
                        and ![a chart](c.png).\n\n> ~~Not~~ *now*.\n";
        assert_eq!(
            plain(markdown),
            "Done\nThe total is in total(), see the docs and a chart.\nNot now."
        );
    }

    #[test]
    fn keeps_what_is_in_a_fence_and_drops_the_fence() {
        let markdown = "Run:\n\n```sh\npnpm test\npnpm lint\n```\n\nOK?";
        assert_eq!(plain(markdown), "Run:\npnpm test\npnpm lint\nOK?");
    }

    #[test]
    fn leaves_out_the_fences_a_thread_draws() {
        let ui = "```ui\n{\"type\": \"badge\", \"label\": \"ok\"}\n```";
        let html = "```HTML preview\n<!doctype html>\n<p>Hi</p>\n```";
        assert_eq!(
            plain(&format!("Before.\n\n{ui}\n\n{html}\n\nAfter.")),
            "Before.\nAfter."
        );
        assert_eq!(plain(ui), "");
    }

    #[test]
    fn keeps_a_line_per_item_and_row() {
        let markdown = "Pick one:\n1. keep it\n2. drop it\n   - and its test\n\n\
                        - [x] built\n- [ ] tried\n\n| step | ms |\n| - | - |\n| cart | 40 |\n";
        assert_eq!(
            plain(markdown),
            "Pick one:\n1. keep it\n2. drop it\n• and its test\n• [x] built\n• [ ] tried\n\
             step  ms\ncart  40"
        );
    }

    #[test]
    fn keeps_what_looks_like_html() {
        assert_eq!(
            plain("It returns Option<String>."),
            "It returns Option<String>."
        );
    }

    #[test]
    fn cuts_at_utf16_units_without_splitting_a_character() {
        assert_eq!(of_markdown("abcdef", 6), "abcdef");
        assert_eq!(of_markdown("abcdefg", 6), "abcde…");
        // Each is two units.
        assert_eq!(of_markdown("😀😀😀😀", 6), "😀😀…");
    }
}

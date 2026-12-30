//! A page as text, for an agent: what's on it and what each thing is called,
//! from the browser's own accessibility tree. The page has no say in it and no
//! way to notice.
//!
//! It reads like Playwright MCP's `browser_snapshot` (0.0.88), which agents
//! know: a line per element with its role, name and state, and a `ref` to act
//! on it by.

use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, fmt::Write as _};
use url::Url;

/// An `Accessibility.AXNode`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AxNode {
    node_id: String,
    ignored: bool,
    role: Said,
    name: Said,
    value: Said,
    properties: Vec<Property>,
    child_ids: Vec<String>,
    #[serde(rename = "backendDOMNodeId")]
    pub dom_node: Option<i64>,
}

/// An `Accessibility.AXValue`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Said {
    value: Value,
}

impl Said {
    /// On one line, as a page's own line breaks mean nothing.
    fn text(&self) -> String {
        match &self.value {
            Value::String(text) => one_line(text),
            Value::Null => String::new(),
            other => other.to_string(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Property {
    name: String,
    value: Said,
}

impl AxNode {
    pub fn is_frame(&self) -> bool {
        self.role.value == "Iframe"
    }

    fn property(&self, name: &str) -> String {
        let found = self.properties.iter().find(|p| p.name == name);
        found.map(|p| p.value.text()).unwrap_or_default()
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What one frame has, with the frames in it by the node that holds each.
#[derive(Debug, Default)]
pub struct Tree {
    /// How to speak to it, and which it is.
    pub session: String,
    pub frame: String,
    pub nodes: Vec<AxNode>,
    pub frames: HashMap<i64, Tree>,
}

/// Where an element is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    pub session: String,
    pub frame: String,
    pub node: i64,
    /// What the snapshot called it: `button "Save"`.
    pub label: String,
}

/// The refs an agent has been given. A number is never used twice, so one from
/// a page that's gone can't come to mean something else.
#[derive(Debug, Default)]
pub struct Refs {
    last: u32,
    numbers: HashMap<(String, i64), u32>,
    places: HashMap<u32, Place>,
}

impl Refs {
    /// The page is another one.
    pub fn clear(&mut self) {
        self.numbers.clear();
        self.places.clear();
    }

    fn give(&mut self, tree: &Tree, node: i64, label: String) -> u32 {
        let last = &mut self.last;
        let number = *self
            .numbers
            .entry((tree.session.clone(), node))
            .or_insert_with(|| {
                *last += 1;
                *last
            });
        let place = Place {
            session: tree.session.clone(),
            frame: tree.frame.clone(),
            node,
            label,
        };
        self.places.insert(number, place);
        number
    }

    /// The element an agent means by `target`: `e5`, however it wraps that.
    pub fn find(&self, target: &str) -> Option<&Place> {
        let target = target.trim().trim_matches(['[', ']']);
        let number = target.strip_prefix("ref=").unwrap_or(target);
        self.places.get(&number.strip_prefix('e')?.parse().ok()?)
    }
}

#[derive(Debug)]
enum Line {
    Element {
        /// `button "Save" [disabled]`.
        head: String,
        number: Option<u32>,
        value: String,
        inside: Vec<Line>,
    },
    /// Words that belong to the line above.
    Words(String),
}

/// The page, or what's in the element with the number `within`. `depth` cuts it
/// off so many levels down.
pub fn render(
    page: &Tree,
    refs: &mut Refs,
    within: Option<&Place>,
    depth: Option<usize>,
) -> Option<String> {
    let number = within.map(|place| refs.numbers[&(place.session.clone(), place.node)]);
    let mut lines = Lines { refs, origin: None }.of_tree(page);
    if let Some(number) = number {
        lines = vec![take(lines, number)?];
    }
    let mut out = String::new();
    print(&lines, 0, depth.unwrap_or(usize::MAX), &mut out);
    Some(out)
}

/// The line with this number, out of these.
fn take(lines: Vec<Line>, wanted: u32) -> Option<Line> {
    lines.into_iter().find_map(|line| match line {
        Line::Element { number, .. } if number == Some(wanted) => Some(line),
        Line::Element { inside, .. } => take(inside, wanted),
        Line::Words(_) => None,
    })
}

fn print(lines: &[Line], level: usize, depth: usize, out: &mut String) {
    let indent = "  ".repeat(level);
    for line in lines {
        match line {
            Line::Words(words) => {
                let _ = writeln!(out, "{indent}- text: {words}");
            }
            Line::Element {
                head,
                number,
                value,
                inside,
            } => {
                let _ = write!(out, "{indent}- {head}");
                if let Some(number) = number {
                    let _ = write!(out, " [ref=e{number}]");
                }
                let is_cut = level + 1 >= depth;
                match inside.as_slice() {
                    _ if !value.is_empty() => {
                        let _ = writeln!(out, ": {value}");
                    }
                    [] => out.push('\n'),
                    [Line::Words(words)] => {
                        let _ = writeln!(out, ": {words}");
                    }
                    _ if is_cut => out.push('\n'),
                    inside => {
                        out.push_str(":\n");
                        print(inside, level + 1, depth, out);
                    }
                }
            }
        }
    }
}

/// Roles that say nothing: what's in them counts as in what they're in.
const PLAIN: [&str; 8] = [
    "",
    "none",
    "generic",
    "RootWebArea",
    "LabelText",
    "MenuListPopup",
    "LayoutTable",
    "Section",
];
/// What a reader wouldn't miss.
const LEFT_OUT: [&str; 3] = ["InlineTextBox", "LineBreak", "ListMarker"];
/// Their text is their value.
const FIELDS: [&str; 3] = ["textbox", "searchbox", "spinbutton"];
/// Fields of several parts, whose text is what the parts have.
const PARTED: [&str; 3] = ["Date", "DateTime", "InputTime"];

struct Lines<'a> {
    refs: &'a mut Refs,
    /// Of the frame that's being read: its own links are shown without it.
    origin: Option<String>,
}

impl Lines<'_> {
    fn of_tree(&mut self, tree: &Tree) -> Vec<Line> {
        let Some(root) = tree.nodes.first() else {
            return Vec::new();
        };
        let url = Url::parse(&root.property("url")).ok();
        let origin = url.map(|url| url.origin().ascii_serialization());
        let outer = std::mem::replace(&mut self.origin, origin);
        let by_id = tree.nodes.iter().map(|node| (node.node_id.as_str(), node));
        let lines = self.of(tree, &by_id.collect(), root, false);
        self.origin = outer;
        lines
    }

    /// `is_loose`: it's in something that isn't shown but may well take clicks,
    /// so words in it get a ref of their own.
    fn of(
        &mut self,
        tree: &Tree,
        by_id: &HashMap<&str, &AxNode>,
        node: &AxNode,
        is_loose: bool,
    ) -> Vec<Line> {
        let role = node.role.text();
        let name = node.name.text();
        if LEFT_OUT.contains(&role.as_str()) {
            return Vec::new();
        }
        if role == "StaticText" && !node.ignored {
            if name.is_empty() {
                return Vec::new();
            }
            return match node.dom_node.filter(|_| is_loose) {
                Some(dom_node) => {
                    let label = format!("text {}", quoted(&name));
                    vec![Line::Element {
                        head: "text".into(),
                        number: Some(self.refs.give(tree, dom_node, label)),
                        value: name,
                        inside: Vec::new(),
                    }]
                }
                None => vec![Line::Words(name)],
            };
        }
        let is_plain = node.ignored
            || (PLAIN.contains(&role.as_str()) && (name.is_empty() || role != "generic"));
        let is_loose = match is_plain {
            true => is_loose || (!node.ignored && role != "RootWebArea"),
            false => false,
        };
        // The number goes first, so that they go up along the page.
        let head = (!is_plain).then(|| {
            let mut head = role.to_lowercase();
            if !name.is_empty() {
                let _ = write!(head, " {}", quoted(&name));
            }
            let number = node
                .dom_node
                .map(|dom_node| self.refs.give(tree, dom_node, head.clone()));
            head.push_str(&states(node));
            (head, number)
        });

        let mut inside = Vec::new();
        for child in node
            .child_ids
            .iter()
            .filter_map(|id| by_id.get(id.as_str()))
        {
            for line in self.of(tree, by_id, child, is_loose) {
                match (inside.last_mut(), line) {
                    (Some(Line::Words(before)), Line::Words(words)) => {
                        before.push(' ');
                        before.push_str(&words);
                    }
                    (_, line) => inside.push(line),
                }
            }
        }
        if let Some(frame) = node.dom_node.and_then(|node| tree.frames.get(&node)) {
            inside.extend(self.of_tree(frame));
        }
        let Some((head, number)) = head else {
            return inside;
        };

        let mut value = node.value.text();
        let is_parted = PARTED.contains(&role.as_str());
        if is_parted {
            value = words_in(by_id, node);
        }
        let is_field = is_parted || FIELDS.contains(&role.as_str());
        let says_its_name =
            matches!(inside.as_slice(), [Line::Words(words)] if is_same(words, &name));
        if is_field || says_its_name {
            inside.clear();
        }
        let url = node.property("url");
        if role == "link" && !url.is_empty() {
            let origin = self.origin.as_deref().unwrap_or("null");
            let own = url
                .strip_prefix(origin)
                .filter(|path| path.starts_with('/'));
            let url = own.unwrap_or(&url).to_string();
            inside.insert(
                0,
                Line::Element {
                    head: "/url".into(),
                    number: None,
                    value: url,
                    inside: Vec::new(),
                },
            );
        }
        // A picture's or frame's `url` isn't its value, a choice's options are
        // more than it.
        if !inside.is_empty() {
            value.clear();
        }
        vec![Line::Element {
            head,
            number,
            value,
            inside,
        }]
    }
}

/// `10/12/1815`, from a number for each and the strokes between them.
fn words_in(by_id: &HashMap<&str, &AxNode>, node: &AxNode) -> String {
    if node.role.text() == "StaticText" {
        return node.name.text();
    }
    let children = node
        .child_ids
        .iter()
        .filter_map(|id| by_id.get(id.as_str()));
    children.map(|child| words_in(by_id, child)).collect()
}

/// Whatever spaces the page put between the words.
fn is_same(words: &str, name: &str) -> bool {
    let letters = |text: &str| text.split_whitespace().collect::<String>();
    letters(words) == letters(name)
}

fn quoted(text: &str) -> String {
    Value::from(text).to_string()
}

fn states(node: &AxNode) -> String {
    let mut states = String::new();
    // As Chromium names them, and as Playwright does.
    for (property, shown) in [
        ("focused", "active"),
        ("checked", "checked"),
        ("disabled", "disabled"),
        ("expanded", "expanded"),
        ("invalid", "invalid"),
        ("pressed", "pressed"),
        ("required", "required"),
        ("selected", "selected"),
    ] {
        match node.property(property).as_str() {
            "" | "false" => {}
            "true" => {
                let _ = write!(states, " [{shown}]");
            }
            value => {
                let _ = write!(states, " [{shown}={value}]");
            }
        }
    }
    let level = node.property("level");
    if !level.is_empty() {
        let _ = write!(states, " [level={level}]");
    }
    states
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A tree from `(id, role, name, children)`, the DOM node being the id.
    fn tree(nodes: &[(i64, &str, &str, &[i64])]) -> Tree {
        let node = |(id, role, name, children): &(i64, &str, &str, &[i64])| {
            let children = children.iter().map(i64::to_string);
            serde_json::from_value(json!({
                "nodeId": id.to_string(), "ignored": *role == "none",
                "role": { "type": "role", "value": role },
                "name": { "type": "computedString", "value": name },
                "childIds": Vec::from_iter(children), "backendDOMNodeId": id,
            }))
            .unwrap()
        };
        Tree {
            session: "s".into(),
            frame: "f".into(),
            nodes: nodes.iter().map(node).collect(),
            frames: HashMap::new(),
        }
    }

    fn with(tree: &mut Tree, at: usize, property: &str, value: Value) {
        let value = Said { value };
        let name = property.to_string();
        tree.nodes[at].properties.push(Property { name, value });
    }

    fn shown(tree: &Tree) -> String {
        render(tree, &mut Refs::default(), None, None).unwrap()
    }

    #[test]
    fn what_says_nothing_is_left_out_and_words_in_it_can_be_clicked() {
        let page = tree(&[
            (1, "RootWebArea", "Shop", &[2, 5, 8]),
            (2, "none", "", &[3]),
            (3, "heading", "Our  shop", &[4]),
            (4, "StaticText", "Our shop", &[]),
            (5, "generic", "", &[6]),
            (6, "StaticText", "Open the menu", &[7]),
            (7, "InlineTextBox", "Open the menu", &[]),
            (8, "paragraph", "", &[9, 10, 12]),
            (9, "StaticText", "All you ", &[]),
            (10, "none", "", &[11]),
            (11, "StaticText", "need", &[]),
            (12, "button", "Buy \"it\"", &[]),
        ]);
        assert_eq!(
            shown(&page),
            "- heading \"Our shop\" [ref=e1]\n\
             - text [ref=e2]: Open the menu\n\
             - paragraph [ref=e3]:\n  \
               - text: All you need\n  \
               - button \"Buy \\\"it\\\"\" [ref=e4]\n"
        );
    }

    #[test]
    fn states_values_and_a_links_address_are_told() {
        let mut page = tree(&[
            (1, "RootWebArea", "x", &[2, 3, 5, 6]),
            (2, "checkbox", "Agree", &[]),
            (3, "textbox", "Name", &[4]),
            (4, "StaticText", "Ada", &[]),
            (5, "link", "Docs", &[]),
            (6, "link", "Away", &[]),
        ]);
        with(&mut page, 0, "url", json!("http://a.test/x"));
        with(&mut page, 1, "checked", json!("mixed"));
        with(&mut page, 1, "disabled", json!(true));
        with(&mut page, 2, "focused", json!(true));
        with(&mut page, 2, "invalid", json!("false"));
        with(&mut page, 4, "url", json!("http://a.test/docs"));
        with(&mut page, 5, "url", json!("http://a.test.evil/"));
        page.nodes[2].value.value = json!("Ada");
        assert_eq!(
            shown(&page),
            "- checkbox \"Agree\" [checked=mixed] [disabled] [ref=e1]\n\
             - textbox \"Name\" [active] [ref=e2]: Ada\n\
             - link \"Docs\" [ref=e3]:\n  - /url: /docs\n\
             - link \"Away\" [ref=e4]:\n  - /url: http://a.test.evil/\n"
        );
    }

    #[test]
    fn frames_are_read_where_they_are_and_a_part_can_be_asked_for() {
        let mut page = tree(&[
            (1, "RootWebArea", "x", &[2, 3]),
            (2, "Iframe", "pay", &[]),
            (3, "main", "", &[4]),
            (4, "list", "", &[5]),
            (5, "listitem", "", &[6]),
            (6, "button", "Go", &[]),
        ]);
        let mut inner = tree(&[(1, "RootWebArea", "y", &[6]), (6, "button", "Pay", &[])]);
        inner.session = "other".into();
        page.frames.insert(2, inner);
        let mut refs = Refs::default();
        let all = render(&page, &mut refs, None, None).unwrap();
        assert!(all.starts_with("- iframe \"pay\" [ref=e1]:\n  - button \"Pay\" [ref=e2]\n"));
        // The same DOM number in another process is another element.
        let place = refs.find("[ref=e2]").unwrap().clone();
        assert_eq!((place.session.as_str(), place.node), ("other", 6));
        assert_eq!(place.label, "button \"Pay\"");

        let list = refs.find("e4").unwrap().clone();
        let part = render(&page, &mut refs, Some(&list), None).unwrap();
        assert_eq!(
            part,
            "- list [ref=e4]:\n  - listitem [ref=e5]:\n    - button \"Go\" [ref=e6]\n"
        );
        let top = render(&page, &mut refs, Some(&list), Some(1)).unwrap();
        assert_eq!(top, "- list [ref=e4]\n");
    }

    #[test]
    fn a_ref_keeps_to_its_element_and_isnt_given_again() {
        let page = tree(&[(1, "RootWebArea", "x", &[2]), (2, "button", "A", &[])]);
        let mut refs = Refs::default();
        render(&page, &mut refs, None, None);
        render(&page, &mut refs, None, None);
        assert_eq!(refs.find("e1").unwrap().node, 2);
        refs.clear();
        assert_eq!(refs.find("e1"), None);
        assert!(render(&page, &mut refs, None, None).unwrap().contains("e2"));
        assert_eq!(refs.find("nonsense"), None);
    }
}

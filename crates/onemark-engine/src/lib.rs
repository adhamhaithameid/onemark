//! OneMark's markdown engine.
//!
//! Wraps `comrak` behind OneMark's own AST contract (ADR-0002, ADR-0003). Callers
//! never see a comrak type: the whole point of the boundary is that the parser
//! underneath can be replaced without touching anything above it.
//!
//! The AST mirrors `MarkdownNode` in the technical spec §3 field for field, so the
//! JSON this crate emits deserialises straight into the TypeScript interface.

use std::collections::BTreeMap;

use comrak::nodes::{AlertType, AstNode, ListDelimType, ListType, NodeValue, TableAlignment};
use comrak::Arena;
use serde::Serialize;

/// A node in OneMark's AST. Mirrors `MarkdownNode` in tech spec §3.
///
/// `attrs` is a `BTreeMap` rather than a `HashMap` on purpose: NFR-6 requires
/// byte-identical output on every platform, and hash iteration order is not stable.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MarkdownNode {
    #[serde(rename = "type")]
    pub node_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<MarkdownNode>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub literal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attrs: Option<BTreeMap<String, AttrValue>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<Span>,
}

/// Frees the tree with a loop. The compiler's own version calls itself for each
/// level, and a deep note then overflows the small stack of a Safari worker.
impl Drop for MarkdownNode {
    fn drop(&mut self) {
        let mut rest = self.children.take().unwrap_or_default();
        while let Some(mut node) = rest.pop() {
            rest.append(node.children.as_mut().unwrap_or(&mut Vec::new()));
        }
    }
}

impl MarkdownNode {
    /// Reads an integer attribute. Returns `None` when absent or not an integer.
    pub fn attr_u64(&self, key: &str) -> Option<u64> {
        match self.attrs.as_ref()?.get(key)? {
            AttrValue::Int(n) if *n >= 0 => Some(*n as u64),
            _ => None,
        }
    }

    /// Reads a string attribute.
    pub fn attr_str(&self, key: &str) -> Option<&str> {
        match self.attrs.as_ref()?.get(key)? {
            AttrValue::Str(s) => Some(s),
            _ => None,
        }
    }

    /// Reads a boolean attribute.
    pub fn attr_bool(&self, key: &str) -> Option<bool> {
        match self.attrs.as_ref()?.get(key)? {
            AttrValue::Bool(b) => Some(*b),
            _ => None,
        }
    }

    /// Convenience accessor for children, so callers stop unwrapping `Option<Vec<_>>`.
    pub fn kids(&self) -> &[MarkdownNode] {
        self.children.as_deref().unwrap_or(&[])
    }
}

/// `string | number | boolean | null` on the TypeScript side.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum AttrValue {
    Str(String),
    Int(i64),
    Bool(bool),
    Null,
}

/// A source range. Required for scroll-sync (M1.16) and future inline preview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Span {
    pub start: Point,
    pub end: Point,
}

/// A source position.
///
/// `line` and `column` are 1-based, as comrak reports them. `offset` is a
/// **byte** offset from the start of the document, computed here because comrak
/// does not carry one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Point {
    pub line: usize,
    pub column: usize,
    pub offset: usize,
}

/// Dialect selector. GFM is the only value in v1 (ADR-0008).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Gfm,
}

/// Which extensions the parse enables. Mirrors `ParseOptions.extensions` in tech spec §3.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Extensions {
    pub tables: bool,
    pub strikethrough: bool,
    pub autolink: bool,
    pub task_list: bool,
    pub footnotes: bool,
    /// `> [!NOTE]` — native to comrak, resolved as OQ-3.
    pub alerts: bool,
    /// `$…$` / `$$…$$` delimiters only. Typesetting is renderer-side.
    pub math: bool,
    pub frontmatter: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParseOptions {
    pub dialect: Dialect,
    pub extensions: Extensions,
}

impl ParseOptions {
    /// The v1 configuration: GFM with every extension the done-line requires.
    pub fn gfm() -> Self {
        ParseOptions {
            dialect: Dialect::Gfm,
            extensions: Extensions {
                tables: true,
                strikethrough: true,
                autolink: true,
                task_list: true,
                footnotes: true,
                alerts: true,
                math: true,
                frontmatter: true,
            },
        }
    }
}

impl Default for ParseOptions {
    fn default() -> Self {
        Self::gfm()
    }
}

/// Maximum AST nesting depth.
///
/// Deeper documents are truncated with a `truncated` marker node rather than
/// rendered. This is a product limit, not a stack limit — the conversion itself
/// is iterative and has no depth ceiling — chosen because a document nested
/// thousands of levels deep is pathological rather than useful, and because
/// every downstream consumer (renderers, validators, walkers) would otherwise
/// need its own unbounded recursion to match. Real documents do not approach it.
pub const MAX_DEPTH: usize = 400;

/// How many empty cells one document may add to fill short table rows.
///
/// GitHub fills a short row to the width of the header. The cells grow with the
/// square of the text: 8 KB of short rows made 181 MB of JSON. After this many,
/// a row keeps only the cells that the author wrote. No text is lost, and a
/// real table does not come near the limit.
pub const MAX_FILLED_CELLS: usize = 20_000;

/// Engine identity, surfaced through the `MarkdownEngine` interface.
pub const ENGINE_ID: &str = "comrak-native";
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Parses markdown into OneMark's AST.
pub fn parse(source: &str, options: &ParseOptions) -> MarkdownNode {
    let arena = Arena::new();
    let comrak_options = to_comrak_options(options);
    let root = comrak::parse_document(&arena, source, &comrak_options);
    recover_swallowed_links(&arena, root, source, options);
    limit_filled_cells(root);
    let lines = LineIndex::new(source);
    convert(root, &lines)
}

/// Parses markdown and serialises the AST to JSON — the form that crosses the
/// WASM boundary (tech spec §5, design A).
pub fn parse_to_json(source: &str, options: &ParseOptions) -> String {
    to_json(&parse(source, options))
}

/// Writes the tree as JSON, the same bytes as `serde_json::to_string`.
///
/// serde calls itself three times per level. The worker of Safari has a small
/// stack: a note nested 150 levels deep did not open on iPhone, on Mac or in
/// Safari. This loop keeps its place on the heap instead.
pub fn to_json(root: &MarkdownNode) -> String {
    fn field<T: Serialize>(out: &mut String, name: &str, value: Option<&T>) {
        if let Some(value) = value {
            out.push_str(name);
            out.push_str(&serde_json::to_string(value).expect("AST is always serialisable"));
        }
    }
    fn open(out: &mut String, node: &MarkdownNode) {
        field(out, "{\"type\":", Some(&node.node_type));
        if node.children.is_some() {
            out.push_str(",\"children\":[");
        }
    }

    let mut out = String::new();
    open(&mut out, root);
    let mut path: Vec<(&MarkdownNode, usize)> = vec![(root, 0)];
    while let Some((node, next)) = path.last_mut() {
        if let Some(child) = node.kids().get(*next) {
            if *next > 0 {
                out.push(',');
            }
            *next += 1;
            open(&mut out, child);
            path.push((child, 0));
            continue;
        }
        if node.children.is_some() {
            out.push(']');
        }
        field(&mut out, ",\"literal\":", node.literal.as_ref());
        field(&mut out, ",\"attrs\":", node.attrs.as_ref());
        field(&mut out, ",\"position\":", node.position.as_ref());
        out.push('}');
        path.pop();
    }
    out
}

/// Renders markdown straight to HTML inside Rust — design B in tech spec §5.
///
/// The output is **not** sanitised. Sanitisation is render-layer (NFR-2) and
/// lives in TypeScript beside the rest of the render pipeline.
pub fn render_to_html(source: &str, options: &ParseOptions) -> String {
    let arena = Arena::new();
    let comrak_options = to_comrak_options(options);
    let root = comrak::parse_document(&arena, source, &comrak_options);
    recover_swallowed_links(&arena, root, source, options);
    limit_filled_cells(root);
    let mut out = String::new();
    comrak::format_html(root, &comrak_options, &mut out)
        .expect("formatting into a String cannot fail");
    out
}

/// The comrak option table for `options`. `#[doc(hidden)]`: this leaks the
/// comrak type past the crate boundary on purpose, for the render-spike
/// example (onemark-7et.1) to time parse and render as separate stages.
/// Product callers stay on `parse` / `render_to_html` and never see comrak.
#[doc(hidden)]
pub fn to_comrak_options(options: &ParseOptions) -> comrak::Options<'static> {
    let Dialect::Gfm = options.dialect;
    let ext = options.extensions;

    let mut o = comrak::Options::default();
    o.extension.table = ext.tables;
    o.extension.strikethrough = ext.strikethrough;
    o.extension.autolink = ext.autolink;
    o.extension.tasklist = ext.task_list;
    o.extension.footnotes = ext.footnotes;
    o.extension.alerts = ext.alerts;
    o.extension.math_dollars = ext.math;
    // GitHub's second form, for formulas that hold dollar or star signs: $`x`$.
    o.extension.math_code = ext.math;
    if ext.frontmatter {
        o.extension.front_matter_delimiter = Some("---".to_string());
    }
    // GitHub emits heading anchors; the renderer owns that, so the parser stays quiet.
    o.extension.header_id_prefix = None;
    o
}

/// Removes the empty cells at the end of rows after [`MAX_FILLED_CELLS`].
fn limit_filled_cells<'a>(root: &'a AstNode<'a>) {
    let mut left = MAX_FILLED_CELLS;
    let rows = root
        .descendants()
        .filter(|node| matches!(node.data.borrow().value, NodeValue::TableRow(_)));
    for row in rows {
        let empty: Vec<_> = row
            .reverse_children()
            .take_while(|cell| cell.first_child().is_none() && cell.previous_sibling().is_some())
            .collect();
        match left.checked_sub(empty.len()) {
            Some(rest) => left = rest,
            None => empty.iter().for_each(|cell| cell.detach()),
        }
    }
}

/// Recovers the links that comrak's math attention swallowed (onemark-czp).
///
/// comrak pairs `$` signs BEFORE inline brackets resolve, so
/// `[$http service](https://docs.angularjs.org/api/ng/service/$http)` becomes
/// a bogus math span that spans the `](` and no link is formed. GitHub's
/// tokenizer resolves the brackets instead. When an inline container holds a
/// dollar-math node whose literal contains `](` — real LaTeX never does — the
/// container's source slice is re-parsed with the math extension off and its
/// inline children replace the container's. Brackets win, exactly as on
/// github.com. The demotion belt in `describe` stays for anything this pass
/// bails on, so the product can never render a broken math span.
fn recover_swallowed_links<'a>(
    arena: &'a Arena<'a>,
    root: &'a AstNode<'a>,
    source: &str,
    options: &ParseOptions,
) {
    // Inline containers that may hold a mis-tokenised math span. Table cells
    // are deliberately excluded: their sourcepos slice carries the `|`
    // delimiters, so re-parsing it would re-read the pipes as text. The
    // demotion belt in `describe` handles cells.
    fn holds_inlines(v: &NodeValue) -> bool {
        matches!(v, NodeValue::Paragraph | NodeValue::Heading(_))
    }

    // Collect containers first: splicing mutates the tree, so the scan must
    // not walk a tree that changes under it. Iterative on purpose — the parse
    // tree's depth is attacker-controlled and the wasm32 stack is 1 MB.
    let mut containers: Vec<&AstNode> = Vec::new();
    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if holds_inlines(&node.data.borrow().value) && has_swallowed_math(node) {
            containers.push(node);
        }
        for child in node.children() {
            stack.push(child);
        }
    }
    if containers.is_empty() {
        return;
    }

    let lines = LineIndex::new(source);
    let mut reparse_options = to_comrak_options(options);
    reparse_options.extension.math_dollars = false;

    for container in containers {
        let sp = container.data.borrow().sourcepos;
        let start = lines.offset(sp.start.line, sp.start.column);
        // comrak's end column is inclusive.
        let end = lines.offset(sp.end.line, sp.end.column) + 1;
        let slice = if start < end && end <= source.len() {
            match source.get(start..end) {
                Some(s) => s,
                None => continue,
            }
        } else {
            continue;
        };

        let reparsed = comrak::parse_document(arena, slice, &reparse_options);
        // Exactly one block holding inline children: anything else means the
        // slice split differently than the original parse — leave the
        // container alone and let the demotion belt handle it.
        let block = match reparsed.first_child() {
            Some(b) if b.next_sibling().is_none() && b.first_child().is_some() => b,
            _ => continue,
        };

        let slice_start_line = sp.start.line;
        let slice_start_col = sp.start.column;
        let old: Vec<&AstNode> = container.children().collect();
        for child in old {
            child.detach();
        }
        let new_children: Vec<&AstNode> = block.children().collect();
        for new_child in &new_children {
            shift_sourcepos(new_child, slice_start_line - 1, slice_start_col - 1);
        }
        container.extend(new_children);
    }
}

/// True when the subtree holds a dollar-math node whose literal captured link
/// syntax (`](`) — the signature of comrak's mis-tokenisation.
fn has_swallowed_math<'a>(node: &'a AstNode<'a>) -> bool {
    let mut stack = vec![node];
    while let Some(n) = stack.pop() {
        if let NodeValue::Math(m) = &n.data.borrow().value {
            if m.dollar_math && m.literal.contains("](") {
                return true;
            }
        }
        for child in n.children() {
            stack.push(child);
        }
    }
    false
}

/// Shifts re-parsed source positions back into the parent document's frame:
/// slice line 1 maps to `line_delta + 1`, and slice-line-1 columns gain
/// `col_delta`. The AST's positions stay usable for scroll sync (M1.16).
fn shift_sourcepos<'a>(node: &'a AstNode<'a>, line_delta: usize, col_delta: usize) {
    let mut stack = vec![node];
    while let Some(n) = stack.pop() {
        {
            let mut data = n.data.borrow_mut();
            let sp = &mut data.sourcepos;
            sp.start.line += line_delta;
            sp.end.line += line_delta;
            // Columns shift only for positions that sit on the slice's first
            // line; a node may start and end on different lines.
            if sp.start.line == line_delta + 1 {
                sp.start.column += col_delta;
            }
            if sp.end.line == line_delta + 1 {
                sp.end.column += col_delta;
            }
        }
        for child in n.children() {
            stack.push(child);
        }
    }
}

/// Byte offsets of the start of every line, so a 1-based line/column pair can be
/// resolved to an absolute offset in O(1).
struct LineIndex {
    starts: Vec<usize>,
    len: usize,
}

impl LineIndex {
    fn new(source: &str) -> Self {
        let mut starts = vec![0usize];
        for (i, b) in source.bytes().enumerate() {
            if b == b'\n' {
                starts.push(i + 1);
            }
        }
        LineIndex {
            starts,
            len: source.len(),
        }
    }

    fn offset(&self, line: usize, column: usize) -> usize {
        let base = match self.starts.get(line.saturating_sub(1)) {
            Some(&b) => b,
            None => self.len,
        };
        (base + column.saturating_sub(1)).min(self.len)
    }
}

/// Builds one node once its children are already converted.
fn build<'a>(node: &'a AstNode<'a>, kids: Vec<MarkdownNode>, lines: &LineIndex) -> MarkdownNode {
    let data = node.data.borrow();
    let (node_type, literal, attrs) = describe(&data.value);

    let sp = data.sourcepos;
    let position = Some(Span {
        start: Point {
            line: sp.start.line,
            column: sp.start.column,
            offset: lines.offset(sp.start.line, sp.start.column),
        },
        end: Point {
            line: sp.end.line,
            column: sp.end.column,
            offset: lines.offset(sp.end.line, sp.end.column),
        },
    });

    MarkdownNode {
        node_type,
        children: if kids.is_empty() { None } else { Some(kids) },
        literal,
        attrs: if attrs.is_empty() { None } else { Some(attrs) },
        position,
    }
}

/// Converts comrak's tree into OneMark's AST **iteratively**.
///
/// This was recursive, and that was a denial-of-service bug. Markdown nesting
/// depth is attacker-controlled — `"*".repeat(5000)` produces a tree ~2500 deep —
/// and while a native 8 MB stack absorbs that, the wasm32 stack is 1 MB. Blowing
/// it there is not a clean error: it traps with `memory access out of bounds` and
/// leaves the module instance **permanently unusable**, so one pathological
/// document killed every later render in the session.
///
/// An explicit heap stack removes the depth limit from our own code entirely.
/// `MAX_DEPTH` below is a separate, deliberate product limit.
fn convert<'a>(root: &'a AstNode<'a>, lines: &LineIndex) -> MarkdownNode {
    struct Frame<'a> {
        node: &'a AstNode<'a>,
        next_child: Option<&'a AstNode<'a>>,
        children: Vec<MarkdownNode>,
    }

    let mut stack: Vec<Frame<'a>> = vec![Frame {
        node: root,
        next_child: root.first_child(),
        children: Vec::new(),
    }];

    loop {
        let frame = stack
            .last_mut()
            .expect("stack is never empty before the root is returned");

        if let Some(child) = frame.next_child {
            frame.next_child = child.next_sibling();

            // Beyond the depth limit the subtree is replaced by a marker rather
            // than dropped silently, so a truncated render is visible in the
            // output instead of looking like a rendering bug.
            if stack.len() >= MAX_DEPTH {
                let mut attrs = BTreeMap::new();
                attrs.insert("reason".into(), AttrValue::Str("max_depth_exceeded".into()));
                attrs.insert("limit".into(), AttrValue::Int(MAX_DEPTH as i64));
                stack.last_mut().unwrap().children.push(MarkdownNode {
                    node_type: "truncated".to_string(),
                    children: None,
                    literal: None,
                    attrs: Some(attrs),
                    position: None,
                });
                continue;
            }

            stack.push(Frame {
                node: child,
                next_child: child.first_child(),
                children: Vec::new(),
            });
            continue;
        }

        let frame = stack.pop().expect("checked above");
        let built = build(frame.node, frame.children, lines);
        match stack.last_mut() {
            Some(parent) => parent.children.push(built),
            None => return built,
        }
    }
}

type Described = (String, Option<String>, BTreeMap<String, AttrValue>);

/// Maps a comrak node onto OneMark's vocabulary.
///
/// This function is the entire ADR-0002 boundary: comrak's names and shapes stop
/// here. The match names every node that this comrak version has. comrak marks
/// the enum as open, so a node from a later version becomes `unknown` and its
/// children still render.
fn describe(value: &NodeValue) -> Described {
    let mut attrs: BTreeMap<String, AttrValue> = BTreeMap::new();

    let (name, literal): (&str, Option<String>) = match value {
        NodeValue::Document => ("document", None),
        NodeValue::Paragraph => ("paragraph", None),
        NodeValue::BlockQuote => ("block_quote", None),
        NodeValue::ThematicBreak(_) => ("thematic_break", None),
        NodeValue::SoftBreak => ("soft_break", None),
        NodeValue::LineBreak => ("line_break", None),
        NodeValue::Emph(_) => ("emph", None),
        NodeValue::Strong(_) => ("strong", None),
        NodeValue::Strikethrough(_) => ("strikethrough", None),
        NodeValue::Superscript => ("superscript", None),
        NodeValue::Escaped => ("escaped", None),

        NodeValue::Text(t) => ("text", Some(t.to_string())),
        NodeValue::HtmlInline(h) => ("html_inline", Some(h.clone())),
        NodeValue::Raw(r) => ("raw", Some(r.clone())),
        NodeValue::FrontMatter(f) => ("frontmatter", Some(f.clone())),

        NodeValue::Heading(h) => {
            attrs.insert("level".into(), AttrValue::Int(h.level as i64));
            attrs.insert("setext".into(), AttrValue::Bool(h.setext));
            ("heading", None)
        }

        NodeValue::Code(c) => ("code", Some(c.literal.clone())),

        NodeValue::CodeBlock(c) => {
            attrs.insert("fenced".into(), AttrValue::Bool(c.fenced));
            // GitHub reads only the first word of the info string as the language.
            let lang = c.info.split_whitespace().next().unwrap_or("");
            attrs.insert("info".into(), AttrValue::Str(c.info.clone()));
            attrs.insert("lang".into(), AttrValue::Str(lang.to_string()));
            ("code_block", Some(c.literal.clone()))
        }

        NodeValue::HtmlBlock(h) => ("html_block", Some(h.literal.clone())),

        NodeValue::List(l) => {
            insert_list_attrs(&mut attrs, l);
            ("list", None)
        }
        NodeValue::Item(l) => {
            insert_list_attrs(&mut attrs, l);
            ("item", None)
        }
        NodeValue::TaskItem(t) => {
            attrs.insert("checked".into(), AttrValue::Bool(t.symbol.is_some()));
            attrs.insert(
                "symbol".into(),
                match t.symbol {
                    Some(c) => AttrValue::Str(c.to_string()),
                    None => AttrValue::Null,
                },
            );
            ("task_item", None)
        }

        NodeValue::Table(t) => {
            let alignments: Vec<&str> = t.alignments.iter().map(alignment_name).collect();
            attrs.insert("alignments".into(), AttrValue::Str(alignments.join(",")));
            attrs.insert("columns".into(), AttrValue::Int(t.num_columns as i64));
            attrs.insert("rows".into(), AttrValue::Int(t.num_rows as i64));
            ("table", None)
        }
        NodeValue::TableRow(row) => {
            attrs.insert("header".into(), AttrValue::Bool(row.header));
            ("table_row", None)
        }
        NodeValue::TableCell => ("table_cell", None),

        NodeValue::Link(l) => {
            insert_link_attrs(&mut attrs, l);
            ("link", None)
        }
        NodeValue::Image(l) => {
            insert_link_attrs(&mut attrs, l);
            ("image", None)
        }

        NodeValue::FootnoteDefinition(f) => {
            attrs.insert("name".into(), AttrValue::Str(f.name.clone()));
            attrs.insert(
                "references".into(),
                AttrValue::Int(f.total_references as i64),
            );
            ("footnote_definition", None)
        }
        NodeValue::FootnoteReference(f) => {
            // `ref_num` is deliberately not exposed. comrak assigns footnote
            // numbering during *rendering*, not parsing, so at this point it is
            // always 1 — a field that looks authoritative and is not. Numbering
            // depends on document order of first reference, which makes it a
            // render concern; `packages/renderer` computes it.
            attrs.insert("name".into(), AttrValue::Str(f.name.clone()));
            ("footnote_reference", None)
        }

        NodeValue::Alert(a) => {
            attrs.insert(
                "alert_type".into(),
                AttrValue::Str(alert_name(&a.alert_type).into()),
            );
            attrs.insert(
                "title".into(),
                match &a.title {
                    Some(t) => AttrValue::Str(t.clone()),
                    None => AttrValue::Null,
                },
            );
            attrs.insert("multiline".into(), AttrValue::Bool(a.multiline));
            ("alert", None)
        }

        NodeValue::Math(m) => {
            // Math tokenisation must not swallow link syntax (onemark-7et.3).
            // comrak's math attention pairs `$` signs before brackets resolve,
            // so `[$x service](…/$x)` can produce a math span whose literal
            // contains the `](` it consumed — GitHub renders the link and no
            // math at all. Real LaTeX never contains `](`, so a dollar-math
            // literal carrying it is a mis-tokenisation: demote it back to its
            // raw source text. (Link recovery is comrak's inline precedence,
            // tracked separately.)
            if m.dollar_math && m.literal.contains("](") {
                let fence = if m.display_math { "$$" } else { "$" };
                ("text", Some(format!("{fence}{0}{fence}", m.literal)))
            } else {
                attrs.insert("display".into(), AttrValue::Bool(m.display_math));
                attrs.insert("dollars".into(), AttrValue::Bool(m.dollar_math));
                ("math", Some(m.literal.clone()))
            }
        }

        NodeValue::MultilineBlockQuote(_) => ("block_quote", None),

        // Extensions outside v1 (ADR-0008). Disabled in `to_comrak_options`, so these
        // arms are unreachable in practice — they exist to keep the match total.
        NodeValue::DescriptionList => ("description_list", None),
        NodeValue::DescriptionItem(_) => ("description_item", None),
        NodeValue::DescriptionTerm => ("description_term", None),
        NodeValue::DescriptionDetails => ("description_details", None),
        NodeValue::Highlight => ("highlight", None),
        NodeValue::Underline => ("underline", None),
        NodeValue::Subscript => ("subscript", None),
        NodeValue::SpoileredText => ("spoiler", None),
        NodeValue::Subtext => ("subtext", None),
        NodeValue::EscapedTag(t) => ("escaped_tag", Some(t.to_string())),
        NodeValue::WikiLink(w) => {
            attrs.insert("url".into(), AttrValue::Str(w.url.clone()));
            ("wikilink", None)
        }

        _ => ("unknown", None),
    };

    (name.to_string(), literal, attrs)
}

fn insert_list_attrs(attrs: &mut BTreeMap<String, AttrValue>, l: &comrak::nodes::NodeList) {
    let list_type = match l.list_type {
        ListType::Bullet => "bullet",
        ListType::Ordered => "ordered",
    };
    attrs.insert("list_type".into(), AttrValue::Str(list_type.into()));
    attrs.insert("start".into(), AttrValue::Int(l.start as i64));
    attrs.insert("tight".into(), AttrValue::Bool(l.tight));
    attrs.insert("task_list".into(), AttrValue::Bool(l.is_task_list));
    let delimiter = match l.delimiter {
        ListDelimType::Period => "period",
        ListDelimType::Paren => "paren",
    };
    attrs.insert("delimiter".into(), AttrValue::Str(delimiter.into()));
}

fn insert_link_attrs(attrs: &mut BTreeMap<String, AttrValue>, l: &comrak::nodes::NodeLink) {
    attrs.insert("url".into(), AttrValue::Str(l.url.clone()));
    attrs.insert("title".into(), AttrValue::Str(l.title.clone()));
}

fn alignment_name(a: &TableAlignment) -> &'static str {
    match a {
        TableAlignment::None => "none",
        TableAlignment::Left => "left",
        TableAlignment::Center => "center",
        TableAlignment::Right => "right",
    }
}

fn alert_name(a: &AlertType) -> &'static str {
    match a {
        AlertType::Tip => "tip",
        AlertType::Important => "important",
        AlertType::Warning => "warning",
        AlertType::Caution => "caution",
        // comrak marks the enum as open. `note` is the neutral kind.
        _ => "note",
    }
}

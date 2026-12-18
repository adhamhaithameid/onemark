---
title: "unterminated string
tags: [a, b
  c, d]
nested:
  key: value
    over-indented: still inside?
date: not-a-date
unknown-field: 99999999999999999999999999
---
---
second frontmatter block right after the first
---

# Frontmatter abuse

The body starts after two frontmatter blocks. The parser must pick one
interpretation, not crash, and not treat the second fence as content to
render as a table row separator.

| not | a | table |

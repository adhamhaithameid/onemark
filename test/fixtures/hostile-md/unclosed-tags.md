# Unclosed tags and fences

This document never closes anything. The renderer must not leak structure
across documents, and the parser must still terminate.

<b>bold that never ends

<i>italic that never ends

<div class="callout">a div that swallows the rest

```ts
const fence = 'that never closes';

| a | b |
| --- | --- |
| 1 | 2 |

> a quote that never ends

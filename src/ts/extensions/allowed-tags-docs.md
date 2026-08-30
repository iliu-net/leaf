---
title: Allowed Tags
---

# Allowed Tags

The allowed-tags plugin lets you whitelist a small set of safe HTML tags
that pass through to the rendered output even when `html: false` is set
(otherwise all raw HTML in the source is escaped).

Two kinds of tags are supported, distinguished by a trailing `/` in the
config entry name:

| Config    | Mode   | What it matches                        |
|-----------|--------|----------------------------------------|
| `"br/"`   | Void   | `<br>`, `<br/>`, `<br />` → `<br>`    |
| `"mark"`  | Wrap   | `<mark>content</mark>` → renders inner content as markdown |

## Void tags

Void tags are self-closing elements like `<br>`, `<hr>`, or `<wbr>`.
Add them with a trailing `/` in the config name:

```markdown
First line<br>second line
```

Renders as:

> First line<br>second line

All three forms (`<br>`, `<br/>`, `<br />`) are recognised and
normalised to the simple form (`<br>`).

## Wrap tags

Wrap tags surround content. The inner content is parsed for nested
markdown — bold, italic, links, code, etc. all work:

```markdown
This is <mark>**highlighted** text with a [link](https://example.com)</mark> here.
```

Renders as:

> This is <mark>**highlighted** text with a <a href="https://example.com">link</a></mark> here.

## Configuration

Add the plugin to your `markdown.plugins` with a list of tag names:

```php
$spa_config['markdown']['plugins'] = [
    ['allowed-tags', ['br/', 'hr/', 'mark']],
];
```

This enables `<br>` and `<hr>` as void (self-closing) tags, and
`<mark>` as a wrapping tag.

The plugin takes a **single option**: an array of tag names.  Tags
ending with `/` are void; everything else is a wrap tag.

## Caveats

### Only the listed tags

Only the exact tags listed in the config are allowed.  Any other raw
HTML — `<script>`, `<div>`, `<iframe>`, etc. — remains escaped.

### No attributes

Tags must be bare — no attributes, no extra whitespace.  `<br>` works;
`<br class="foo">` does not and will be escaped.

### Wrap tags must be properly closed

`<mark>content</mark>` works.  `<mark>unclosed` does not — the opening
`<mark>` will be escaped as literal text.

### Nesting wrap tags

Wrap tags can contain inline markdown but **not** other wrap tags:

```markdown
<ins><mark>nested</mark></ins>  <!-- won't work -->
```

The outermost tag wins; the inner one will be escaped.

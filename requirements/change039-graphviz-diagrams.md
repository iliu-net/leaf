# Change 039 — Graphviz DOT diagram renderer

## Summary

Add Graphviz as a fenced code block renderer, converting DOT graph
definitions into inline SVG via a lazy-loaded WebAssembly module
(`@viz-js/viz`).

## Motivation

DOT is the de-facto standard for describing graphs declaratively —
flowcharts, dependency trees, class/ER diagrams, network topologies.
Rendering them at view time keeps the source as editable plain text
while producing publication-quality SVG.

This change reverses an earlier recorded decision: `markdown.md`
listed the Graphviz family under **"Considered but Not implemented"**,
rejecting `viz-js/viz` because of its ~1.5 MB WASM bundle.  That
objection is resolved by the fence-hydration pipeline (change016):
the module is dynamically imported **only when a note actually
contains a graphviz block**, so the cost is paid exclusively by notes
that use diagrams — the same pattern already used by mermaid, svgbob,
and mathjax.  `@viz-js/viz` was chosen over the `@hpcc-js/wasm`
example in change016 because viz.js is the canonical
Graphviz-compiled-to-WASM port (MIT licensed) and exposes a simple
`renderString()` API.

## Usage

Fenced code blocks tagged `graphviz`, `dot`, or `gv`:

````markdown
```graphviz
digraph G {
  rankdir=LR;
  leaf [shape=box, style=filled, fillcolor="#7cc27c"];
  server [shape=box];
  leaf -> server [label="sync"];
}
```
````

### Choosing a layout engine

The layout *engine* is separate from the DOT language.  Three ways to
select it, in order of precedence:

1. **`layout` graph attribute** in the DOT source (always wins):
   `graph G { layout=circo; a -- b -- c -- d -- a; }`
2. **Engine name as the fence tag** — `neato`, `fdp`, `sfdp`,
   `circo`, `twopi`, `osage`, and `patchwork` are all valid tags.
3. **Default** — `dot` is used when no engine is specified.

| Engine | Style | Use for |
|---|---|---|
| `dot` | Hierarchical (top→bottom by default) | Most graphs: flowcharts, dependency trees, class/ER diagrams |
| `neato` | Spring model, edges ~equal length | Undirected networks, meshes |
| `fdp` | Force-directed, faster `neato` | Larger undirected graphs |
| `sfdp` | Multi-scale force-directed | Very large graphs (thousands of nodes) |
| `circo` | Circular ring layout | Cycles, cluster relationships, bus topologies |
| `twopi` | Radial (concentric circles) | Star/root-centred structures |
| `osage` | Packed cluster array | Grid-like arrangements of connected components |
| `patchwork` | Squarified treemap | Treemaps; needs `area` attributes |

The `nop`/`nop1`/`nop2` debug placeholders are deliberately **not**
exposed as fence tags — use the `layout=` attribute for those.

## Architecture

| Layer | Mechanism |
|---|---|
| Fence renderer | Matches `graphviz` / `dot` / `gv` / engine-name tags, wraps blocks with `data-lang="graphviz"`, `data-engine="<tag>"`, and base64-encoded `data-source` |
| Hydrator | Dynamically imports `@viz-js/viz`, compiles the WASM module **once per page** (`instance()`), reuses it for every block; each block renders via `renderString(source, { format: 'svg', engine })` |
| Loading | ~1.5 MB WASM binary is code-split and fetched only when the first graphviz block appears on the page |
| Styling | `.graphviz-diagram` wrapper gives the SVG a light background (Graphviz defaults to black strokes on transparent, unreadable on dark themes) with `overflow-x: auto`; `bgcolor="transparent"` in the DOT source opts out |

## Files changed

| File | Change |
|---|---|
| `src/ts/extensions/graphviz.ts` | New plugin: fence renderer + hydrator + system-note registration |
| `src/ts/extensions/graphviz-docs.md` | Help documentation (system note `@help:markdown:graphviz`) |
| `src/ts/markdown.ts` | Added `graphviz` to plugin registry |
| `src/css/layout.css` | `.graphviz-diagram` background, border-radius, overflow, SVG sizing |
| `api/config.php-sample` | Added `'graphviz'` to the default `markdown.plugins` list |
| `src/ts/system-notes/content/copyright.md` | Added Viz.js (MIT) attribution |
| `package.json` | Added `@viz-js/viz` dependency |

## Configuration

No options required.  Activate by adding `"graphviz"` to
`markdown.plugins` (enabled by default in the sample config):

```json
{
  "markdown": {
    "plugins": ["graphviz"]
  }
}
```

See the [Graphviz documentation](https://graphviz.org/documentation/)
for the complete DOT language reference.

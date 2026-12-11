---
title: Graphviz Diagrams
---

# Graphviz Diagrams

The graphviz plugin renders [DOT](https://graphviz.org/doc/info/lang.html)
graph definitions as SVG graphics using
[viz-js](https://github.com/mdaines/viz-js), a WebAssembly build of
[Graphviz](https://graphviz.org/).  The renderer is lazy-loaded and is
only fetched when a note containing a Graphviz block is opened.

## Usage

Use fenced code blocks with the `graphviz` (or `dot` / `gv`) language tag:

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

## Choosing a layout engine

The layout *engine* is separate from the DOT language itself.  Three
ways to select it, in order of precedence:

1. **`layout` graph attribute** in the DOT source (always wins):

   ```graphviz
   graph G {
     layout=circo;
     a -- b -- c -- d -- a;
   }
   ```

2. **Engine name as the fence tag** — `neato`, `fdp`, `sfdp`, `circo`,
   `twopi`, `osage` and `patchwork` are all valid tags:

   ````markdown
   ```circo
   digraph G { a -> b -> c -> a }
   ```
   ````

3. **Default** — `dot` is used when no engine is specified.

Which engine to pick:

| Engine | Style | Use for |
|--------|-------|---------|
| `dot` | Hierarchical (top→bottom by default) | Most graphs: flowcharts, dependency trees, class/ER diagrams. The default — start here. |
| `neato` | Spring model, edges ~equal length | Undirected networks, meshes, anything without a natural hierarchy. |
| `fdp` | Force-directed, faster `neato` | Larger undirected graphs where `neato` is too slow. |
| `sfdp` | Multi-scale force-directed | Very large graphs (thousands of nodes). |
| `circo` | Circular ring layout | Cycles, cluster relationships, bus topologies. |
| `twopi` | Radial (concentric circles) | Star/root-centred structures, org charts from a centre. |
| `osage` | Packed cluster array | Grid-like arrangements of connected components. |
| `patchwork` | Squarified treemap | Treemaps; needs `area` attributes to be meaningful. |

The `rankdir=LR` attribute (with `dot`) flips hierarchical graphs to
flow left→right.

## Configuration

No configuration options are required.  Add `"graphviz"` to the
`markdown.plugins` list in your spa-config:

```json
{
  "markdown": {
    "plugins": ["graphviz"]
  }
}
```

See the [Graphviz documentation](https://graphviz.org/documentation/)
for the complete DOT language reference.

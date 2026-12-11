/**
 * graphviz.ts — Graphviz (DOT) diagram rendering via the fence hydration pipeline
 *
 * Plugin contract: default-export a function `(md, options?) => void`.
 *
 * On load:
 *   1. Registers a fence renderer for the "graphviz", "dot" and "gv"
 *      language tags — plus one tag per layout engine (neato, fdp, ...)
 *      for per-block engine selection — wrapping matching blocks with
 *      data-lang="graphviz", data-engine and base64-encoded source
 *   2. Registers a "graphviz" hydrator that lazy-loads @viz-js/viz
 *      (Graphviz compiled to WebAssembly) and renders DOT definitions
 *      to inline SVG
 */

import type MarkdownIt from 'markdown-it';
import { registerFenceRenderer } from '../markdown.js';
import { registerHydrator } from '../fence-hydrate.js';
import { registerSystemNote } from '../system-notes/registry.js';
import graphvizDocs from './graphviz-docs.md';

registerSystemNote({
  id: '@help:markdown:graphviz',
  label: 'Graphviz Diagrams',
  content: () => graphvizDocs,
});

// ── Plugin entry point ─────────────────────────────────────────────────────

const plugin: (md: MarkdownIt, options?: any) => void = (_md, _opts) => {
  // No per-instance configuration needed — Graphviz attributes are
  // specified in the DOT source itself.
};

export default plugin;

// ── Fence renderer (graphviz / dot / gv / engine tags) ─────────────────────
// Wraps fenced code blocks tagged "graphviz", "dot" or "gv" with
// data-lang and data-source so the hydrator can pick them up later.
//
// Each layout engine name is also accepted as a fence tag (```neato,
// ```circo, ...) and selects that engine for the block via data-engine.
// The "layout" graph attribute in the DOT source has the same effect and
// takes precedence (Graphviz ≥ 2.47), so blocks can mix both styles.
// Registered on module load so the fence chain is set up before any
// markdown parsing happens.

/** Layout engines exposed as fence tags.  nop/nop1/nop2 are no-op
 *  debug placeholders, not real layouts, so they are deliberately left
 *  out — use the `layout=` attribute for those. */
const ENGINE_TAGS = ['circo', 'dot', 'fdp', 'neato', 'osage', 'patchwork', 'sfdp', 'twopi'];

registerFenceRenderer(['graphviz', 'dot', 'gv', ...ENGINE_TAGS], (tokens, idx) => {
  const info = tokens[idx].info.trim().split(/\s+/)[0];
  const engine = ENGINE_TAGS.includes(info) ? info : 'dot';
  const source = tokens[idx].content;
  const encoded = btoa(unescape(encodeURIComponent(source)));
  const escaped = tokens[idx].content; // already HTML-escaped by markdown-it
  return (
    `<pre><code class="language-graphviz"`
    + ` data-lang="graphviz" data-engine="${engine}" data-source="${encoded}">`
    + escaped
    + `</code></pre>`
  );
});

// ── Hydrator registration ──────────────────────────────────────────────────
//
// @viz-js/viz bundles Graphviz as WebAssembly (~1.5 MB).  It is dynamically
// imported only when at least one graphviz code block exists on the page,
// so the cost is paid exclusively by notes that actually contain diagrams.

registerHydrator('graphviz', async () => {
  const { instance } = await import('@viz-js/viz');

  // instance() compiles the WASM module — do it once, then reuse the
  // same Viz instance for every block on the page.
  const viz = await instance();

  return async (source: string, el: HTMLElement) => {
    // Fence-tag engine (```neato, ...) as the render engine.  A
    // `layout=` graph attribute in the DOT source itself overrides this
    // per Graphviz semantics.
    const engine = el.dataset.engine || 'dot';
    const svg = viz.renderString(source, { format: 'svg', engine });
    return `<div class="graphviz-diagram">${svg}</div>`;
  };
});


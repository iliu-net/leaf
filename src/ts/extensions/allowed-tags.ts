/**
 * allowed-tags.ts — Allow a curated set of HTML tags even when html: false
 *
 * Two kinds of tags are supported, distinguished by a trailing slash in
 * the config entry:
 *
 *   Void tags:    "br/"   — self-closing; matches <br>, <br/>, <br />
 *   Wrap tags:    "mark"  — matches <mark>content</mark>; inner content
 *                           is parsed for nested markdown.
 *
 * Usage (in server spa-config.json or DEFAULT_SPA_CONFIG.plugins):
 *   ["allowed-tags", ["br/", "mark", "ins"]]
 *
 * Plugin contract: default-export a function `(md: MarkdownIt, tags?: string[]) => void`.
 */

import type MarkdownIt from 'markdown-it';
import { registerSystemNote } from '../system-notes/registry.js';
import allowedTagsDocs from './allowed-tags-docs.md';

registerSystemNote({
  id: '@help:markdown:allowed-tags',
  label: 'Allowed Tags',
  content: () => allowedTagsDocs,
});

// ── Parse config entries ───────────────────────────────────────────────────

interface TagConfig {
  voidTags: string[];          // bare tag names that are self-closing (e.g. "br")
  voidLiterals: string[];      // all literal forms, sorted longest-first
  voidLiteralMap: Record<string, string>;  // literal → normalised output
  wrapTags: string[];          // bare tag names that wrap content (e.g. "mark")
}

function parseTagConfig(entries: string[]): TagConfig {
  const voidSet = new Set<string>();
  const wrapSet = new Set<string>();

  for (const entry of entries) {
    const t = entry.trim();
    if (!t) continue;
    if (t.endsWith('/')) {
      voidSet.add(t.slice(0, -1));
    } else {
      wrapSet.add(t);
    }
  }

  // Build void-tag literal map: <br>, <br/>, <br /> all → <br>
  const voidLiteralMap: Record<string, string> = {};
  for (const tag of voidSet) {
    voidLiteralMap[`<${tag}>`]   = `<${tag}>`;
    voidLiteralMap[`<${tag}/>`]  = `<${tag}>`;
    voidLiteralMap[`<${tag} />`] = `<${tag}>`;
  }

  const voidLiterals = Object.keys(voidLiteralMap).sort((a, b) => b.length - a.length);

  return {
    voidTags: [...voidSet],
    voidLiterals,
    voidLiteralMap,
    wrapTags: [...wrapSet],
  };
}

// ── Inline rule ────────────────────────────────────────────────────────────

function allowedTagRule(state: any, silent: boolean, cfg: TagConfig): boolean {
  const src = state.src;
  const pos = state.pos;

  // 1. Try void-tag literals first (fast exact-match)
  for (const literal of cfg.voidLiterals) {
    if (src.startsWith(literal, pos)) {
      if (!silent) {
        const token = state.push('html_inline', '', 0);
        token.content = cfg.voidLiteralMap[literal];
      }
      state.pos += literal.length;
      return true;
    }
  }

  // 2. Try wrapping tags: <tag>content</tag>
  for (const tag of cfg.wrapTags) {
    const openTag = `<${tag}>`;
    if (!src.startsWith(openTag, pos)) continue;

    const closeTag = `</${tag}>`;
    const closePos = src.indexOf(closeTag, pos + openTag.length);
    if (closePos === -1) continue;

    // Don't match empty content (avoids <mark></mark> producing nothing useful)
    if (closePos === pos + openTag.length) continue;

    const content = src.slice(pos + openTag.length, closePos);

    if (!silent) {
      const md: MarkdownIt = state.md;
      const rendered = md.renderInline(content);
      const token = state.push('html_inline', '', 0);
      token.content = openTag + rendered + closeTag;
    }

    state.pos = closePos + closeTag.length;
    return true;
  }

  return false;
}

// ── Plugin entry point ─────────────────────────────────────────────────────

const plugin: (md: MarkdownIt, tags?: string[]) => void = (md, tags = []) => {
  const cfg = parseTagConfig(tags);
  if (cfg.voidLiterals.length === 0 && cfg.wrapTags.length === 0) return;

  // Run before the stock `html_inline` rule so we intercept < before
  // markdown-it escapes it.
  md.inline.ruler.before('html_inline', 'allowed_tags',
    (state, silent) => allowedTagRule(state, silent, cfg),
  );
};

export default plugin;

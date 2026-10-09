/**
 * CodeTab.tsx — CodeMirror editor tab.
 *
 * Phase 4b: lazy-loads createEditor from setup.ts, wraps it in a
 *           useRef + useEffect pattern.  Title input at top writes
 *           to frontmatter.  CM body merges with frontmatter on
 *           every change.  Shows an error if CM fails to load.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { useAppState } from '../state/AppContext.js';
import { useNotes } from '../hooks/useNotes.js';
import { parseFrontmatter, updateFrontmatter } from '../frontmatter.js';
import type { CMView } from '../codemirror/setup.js';

/** Replace the body portion of raw content (after frontmatter) with new body. */
function replaceBody(rawContent: string, newBody: string): string {
  const m = rawContent.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (m) return m[0] + newBody;
  return newBody;
}

export default function CodeTab() {
  const { activeNoteId, activeNoteContent } = useAppState();
  const { setContent } = useNotes();

  const containerRef = useRef<HTMLDivElement>(null);
  const cmRef = useRef<CMView | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // Tracks the last content value we pushed to React state via setContent.
  // When the sync effect fires, we compare incoming activeNoteContent to
  // this ref.  If they match, the change is our own echoing back — skip.
  // If they differ, an external actor (autosave revert, server sync, etc.)
  // changed the content and we must sync it into CodeMirror.
  const lastPushedRef = useRef<string | null>(null);
  // Tracks which note's content CodeMirror currently displays.  The echo
  // skip above is only valid while the incoming content belongs to THIS
  // note.  Without this check, switching away and back to a note whose
  // stored content equals lastPushed (e.g. the note we just edited) is
  // mistaken for an echo, and CM keeps showing the previous note's source.
  const displayedNoteRef = useRef<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Stable refs so the CM change handler (registered once on mount)
  // always reads the latest values without stale closures.
  const contentRef = useRef(activeNoteContent);
  contentRef.current = activeNoteContent;
  const activeNoteIdRef = useRef(activeNoteId);
  activeNoteIdRef.current = activeNoteId;
  const setContentRef = useRef(setContent);
  setContentRef.current = setContent;

  // ── CM change handler (stable — no deps that change) ──
  const handleCMChange = useCallback(() => {
    if (!cmRef.current) return;
    const body = cmRef.current.state.doc.toString();
    const raw = contentRef.current || '';
    const merged = replaceBody(raw, body);
    if (merged !== raw) {
      lastPushedRef.current = merged;
      setContentRef.current(merged);
    }
  }, []);

  // ── Title change handler ──
  const handleTitleChange = useCallback(() => {
    const title = titleRef.current?.value.trim() || '';
    const raw = contentRef.current || '';
    const fm = parseFrontmatter(raw);
    const curTitle = typeof fm.meta['title'] === 'string' ? fm.meta['title'] : '';
    if (title === curTitle) return;
    const updated = updateFrontmatter(raw, { title: title || undefined });
    lastPushedRef.current = updated;
    setContentRef.current(updated);
  }, []);

  // ── Create CM on mount ──
  useEffect(() => {
    let cancelled = false;

    import('../codemirror/setup.js')
      .then(mod => {
        if (cancelled || !containerRef.current) return;
        const raw = contentRef.current || '';
        const fm = parseFrontmatter(raw);
        cmRef.current = mod.createEditor(containerRef.current, fm.body, handleCMChange);
        displayedNoteRef.current = activeNoteIdRef.current;

        // Populate title input
        if (titleRef.current) {
          titleRef.current.value = typeof fm.meta['title'] === 'string' ? fm.meta['title'] as string : '';
        }
      })
      .catch(err => {
        if (!cancelled) {
          console.error('[CodeTab] CM load failed:', err);
          setLoadError('CodeMirror failed to load. Please reload the page.');
        }
      });

    return () => {
      cancelled = true;
      cmRef.current?.destroy();
      cmRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Sync external content changes → CM + title ──
  useEffect(() => {
    // If the incoming content matches what WE last pushed to React state AND
    // it belongs to the note CM is currently displaying, this is our own
    // change echoing back — nothing to sync.  The note-id check matters:
    // after navigating to another note and back, the active note's content
    // can still equal lastPushed (it was saved from our edit), but CM is
    // showing the intermediate note — we must sync then.
    const isEcho =
      activeNoteId !== null &&
      activeNoteId === displayedNoteRef.current &&
      activeNoteContent === lastPushedRef.current;
    if (isEcho) return;

    // activeNoteContent is string | null.  An empty note has content "" —
    // that's a valid value we must sync (clears CM).  Only bail on null.
    if (activeNoteContent === null || !cmRef.current) return;

    const fm = parseFrontmatter(activeNoteContent);

    // Sync CM body — preserve cursor position so the caret doesn't
    // jump to the start if a legitimate external sync arrives mid-edit.
    const currentBody = cmRef.current.state.doc.toString();
    if (fm.body !== currentBody) {
      const cursor = cmRef.current.state.selection.main.head;
      cmRef.current.dispatch({
        changes: { from: 0, to: cmRef.current.state.doc.length, insert: fm.body },
      });
      // Restore cursor, clamped to the new doc length.
      const safe = Math.min(cursor, fm.body.length);
      cmRef.current.dispatch({
        selection: { anchor: safe },
      });
    }

    // Sync title input
    if (titleRef.current) {
      const title = typeof fm.meta['title'] === 'string' ? fm.meta['title'] : '';
      if (titleRef.current.value !== title) {
        titleRef.current.value = title;
      }
    }

    // CM now displays this note's content.
    displayedNoteRef.current = activeNoteId;
  }, [activeNoteId, activeNoteContent]);

  // ── Error state ──
  if (loadError) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          padding: '24px',
          color: 'var(--text-3)',
          fontFamily: 'var(--font-mono)',
          fontSize: '13px',
        }}
      >
        {loadError}
      </div>
    );
  }

  return (
    <>
      <input
        ref={titleRef}
        id="code-title"
        type="text"
        placeholder="Untitled"
        className="code-title-input"
        spellCheck={false}
        aria-label="Note title"
        onChange={handleTitleChange}
      />
      <div ref={containerRef} style={{ flex: 1, minHeight: 0 }} />
    </>
  );
}

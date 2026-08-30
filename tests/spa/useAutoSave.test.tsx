/**
 * useAutoSave.test.tsx — Tests for the autosave hook, including the
 * stale-closure race condition that caused cursor jumps.
 *
 * The bug: the setTimeout callback captured activeNoteContent from the
 * render closure.  If the user kept typing between the timer being armed
 * and it firing, the autosave would write the older content to IndexedDB.
 * The change-bus subscriber would then detect the divergence and dispatch
 * NOTE_SELECTED with the stale DB version, reverting the editor and
 * yanking the cursor to position 0.
 *
 * The fix: the timer now reads from a ref (contentRef.current) that is
 * always current with the latest render.
 *
 * TEST STRATEGY:
 * We simulate the race by firing the timer WITHOUT letting React run
 * its effect cleanup first.  Under real conditions, the race window is:
 *   timer fires (macrotask) → callback begins → awaits inside saveNote
 *   yield to microtasks → user types → React re-render → state changes
 *   → callback resumes and saves the stale closure value.
 *
 * With fake timers we replicate this by:
 *   1. Arm the timer (content "old" in closure)
 *   2. Change state to "new" — but skip act() so React cleanup doesn't
 *      cancel the old timer
 *   3. Advance the timer → the old callback fires with its closure
 *   4. Verify: FIXED code reads from ref → sees "new"
 *              BROKEN code reads from closure → sees "old"
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders, act } from './test-utils.js';
import { useAppDispatch } from '../../src/ts/state/AppContext.js';
import { useAutoSave } from '../../src/ts/hooks/useAutoSave.js';

/* ── Mocks ──────────────────────────────────────────────────────────────── */

const mockSaveNote = vi.fn().mockResolvedValue({ ok: true });

vi.mock('../../src/ts/hooks/useNotes.js', () => ({
  useNotes: () => ({
    saveNote: mockSaveNote,
    setContent: vi.fn(),
    loadNote: vi.fn(),
    refreshList: vi.fn(),
    createNote: vi.fn(),
    deleteNote: vi.fn(),
    renameNote: vi.fn(),
    fullTextSearch: vi.fn(),
    clearEditor: vi.fn(),
    noteList: [],
    activeNoteId: null,
    activeNoteContent: null,
  }),
}));

vi.mock('../../src/ts/config.js', () => ({
  getAutosaveConfig: vi.fn(() => ({
    enabled: true,
    delay_ms: 3000,
  })),
  getEditTimeConfig: vi.fn(() => ({ inactivity_sec: 300 })),
}));

vi.mock('../../src/ts/edit-time.js', () => ({
  start: vi.fn(),
  stop: vi.fn(),
  noteActivity: vi.fn(),
  getCurrentSeconds: vi.fn(() => 0),
}));

// These modules need the real implementations for frontmatter stripping
// so we let them pass through.

/* ── Test component ─────────────────────────────────────────────────────── */

function renderAutoSave(initialContent: string) {
  // Capture the dispatch function outside React so we can fire
  // content changes WITHOUT wrapping them in act().
  let dispatchContent: ((c: string) => void) | null = null;

  function TestComponent() {
    const dispatch = useAppDispatch();

    React.useEffect(() => {
      dispatch({
        type: 'NOTE_SELECTED',
        id: 'n1',
        content: initialContent,
        isSystemNote: false,
        noteData: {
          created_at: 1, updated_at: 1,
          current: 'local', created_by: '', updated_by: '',
          meta: {},
        },
      });
    }, []);

    useAutoSave();

    dispatchContent = (content: string) => {
      dispatch({ type: 'NOTE_CONTENT_CHANGED', content });
    };

    return <div data-testid="autosave-test" />;
  }

  renderWithProviders(<TestComponent />);

  return {
    /** Change content WITHOUT act() — leaves React's effect cleanup
     *  pending so the previously-armed timer is NOT cancelled. */
    changeContentWithoutCleanup(content: string) {
      dispatchContent!(content);
    },
    /** Change content WITH act() — normal path, triggers cleanup. */
    changeContent(content: string) {
      act(() => { dispatchContent!(content); });
    },
  };
}

/* ── Tests ──────────────────────────────────────────────────────────────── */

describe('useAutoSave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockSaveNote.mockClear();
    mockSaveNote.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('stale-closure race condition', () => {
    it('saves the latest content (from ref) when timer fires after state changed without cleanup', async () => {
      const { changeContentWithoutCleanup } = renderAutoSave('initial');

      // Arm the timer — content "old" is in the setTimeout closure.
      act(() => {}); // flush initial React updates so the timer is armed
      changeContentWithoutCleanup('old version');
      act(() => {}); // flush this update so timer is re-armed with "old version"

      // Now change state to "new version" WITHOUT act() — the effect
      // cleanup does NOT run, so the timer set with "old version" is
      // still pending in the fake-timer queue.
      changeContentWithoutCleanup('new version');

      // Fire the timer.  If the code uses a ref, it reads "new version".
      // If it uses the closure, it reads "old version".
      await act(async () => {
        vi.advanceTimersByTime(3500);
      });

      // Flush any pending async work (saveNote is async).
      await vi.runAllTimersAsync();

      expect(mockSaveNote).toHaveBeenCalled();
      const saved = mockSaveNote.mock.calls[0]?.[1];
      expect(saved).toBe('new version');
    });

    it('debounces: re-arms the timer on each content change (normal path)', async () => {
      const { changeContent } = renderAutoSave('abc');

      // Change content several times — each should reset the timer.
      changeContent('def');
      changeContent('ghi');

      // Advance time — only one save should fire (with latest "ghi").
      await act(async () => {
        vi.advanceTimersByTime(3500);
      });
      await vi.runAllTimersAsync();

      expect(mockSaveNote).toHaveBeenCalledTimes(1);
      const saved = mockSaveNote.mock.calls[0]?.[1];
      expect(saved).toBe('ghi');
    });
  });
});

/**
 * NotesPanel — Server-side renderer for the enhanced mod notes (V2).
 *
 * Renders notes with category badges, priority indicators, filter support,
 * and pin toggles. Data is structured as JSON for custom post webview consumption.
 */

import type { NoteV2, NoteCategory, NotePriority } from '../types.js';

// ──────────────────────────────────────────────
// Category Styles
// ──────────────────────────────────────────────

interface CategoryStyle {
  color: string;
  bgColor: string;
  emoji: string;
  label: string;
}

const CATEGORY_STYLES: Record<NoteCategory, CategoryStyle> = {
  info: { color: '#3b82f6', bgColor: '#dbeafe', emoji: '🔵', label: 'Info' },
  warning: { color: '#f59e0b', bgColor: '#fef3c7', emoji: '⚠️', label: 'Warning' },
  action_required: { color: '#ef4444', bgColor: '#fee2e2', emoji: '🔴', label: 'Action Required' },
  resolved: { color: '#22c55e', bgColor: '#dcfce7', emoji: '✅', label: 'Resolved' },
};

// ──────────────────────────────────────────────
// Priority Styles
// ──────────────────────────────────────────────

interface PriorityStyle {
  color: string;
  emoji: string;
  label: string;
  weight: number;
}

const PRIORITY_STYLES: Record<NotePriority, PriorityStyle> = {
  high: { color: '#ef4444', emoji: '🔴', label: 'High', weight: 3 },
  medium: { color: '#f59e0b', emoji: '🟡', label: 'Medium', weight: 2 },
  low: { color: '#9ca3af', emoji: '⚪', label: 'Low', weight: 1 },
};

// ──────────────────────────────────────────────
// Rendered Types
// ──────────────────────────────────────────────

export interface RenderedNote {
  id: string;
  text: string;
  author: string;
  timestamp: number;
  formattedTime: string;
  category: NoteCategory;
  categoryLabel: string;
  categoryEmoji: string;
  categoryColor: string;
  categoryBgColor: string;
  priority: NotePriority;
  priorityLabel: string;
  priorityEmoji: string;
  priorityColor: string;
  pinned: boolean;
}

export interface NoteFilterOption {
  value: NoteCategory | 'all';
  label: string;
  emoji: string;
  count: number;
  active: boolean;
}

export interface NotesPanelData {
  notes: RenderedNote[];
  isEmpty: boolean;
  title: string;
  totalCount: number;
  pinnedCount: number;
  filters: NoteFilterOption[];
  activeFilter: NoteCategory | 'all';
  summary: NoteSummary;
}

export interface NoteSummary {
  info: number;
  warning: number;
  action_required: number;
  resolved: number;
  highPriority: number;
}

// ──────────────────────────────────────────────
// Time Formatting
// ──────────────────────────────────────────────

function formatNoteTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)}d ago`;

  return new Date(timestamp).toLocaleDateString();
}

// ──────────────────────────────────────────────
// Rendering
// ──────────────────────────────────────────────

/**
 * Render a single note into a display-ready format.
 */
export function renderNote(note: NoteV2): RenderedNote {
  const catStyle = CATEGORY_STYLES[note.category] ?? CATEGORY_STYLES.info;
  const priStyle = PRIORITY_STYLES[note.priority] ?? PRIORITY_STYLES.medium;

  return {
    id: note.id,
    text: note.text,
    author: note.author,
    timestamp: note.timestamp,
    formattedTime: formatNoteTime(note.timestamp),
    category: note.category,
    categoryLabel: catStyle.label,
    categoryEmoji: catStyle.emoji,
    categoryColor: catStyle.color,
    categoryBgColor: catStyle.bgColor,
    priority: note.priority,
    priorityLabel: priStyle.label,
    priorityEmoji: priStyle.emoji,
    priorityColor: priStyle.color,
    pinned: note.pinned,
  };
}

/**
 * Compute category counts for filter badges.
 */
function computeSummary(notes: NoteV2[]): NoteSummary {
  const summary: NoteSummary = {
    info: 0,
    warning: 0,
    action_required: 0,
    resolved: 0,
    highPriority: 0,
  };

  for (const note of notes) {
    summary[note.category]++;
    if (note.priority === 'high') {
      summary.highPriority++;
    }
  }

  return summary;
}

/**
 * Build filter options with counts.
 */
function buildFilters(
  notes: NoteV2[],
  activeFilter: NoteCategory | 'all'
): NoteFilterOption[] {
  const summary = computeSummary(notes);

  const filters: NoteFilterOption[] = [
    { value: 'all', label: 'All', emoji: '📋', count: notes.length, active: activeFilter === 'all' },
    { value: 'info', label: 'Info', emoji: '🔵', count: summary.info, active: activeFilter === 'info' },
    { value: 'warning', label: 'Warning', emoji: '⚠️', count: summary.warning, active: activeFilter === 'warning' },
    { value: 'action_required', label: 'Action Required', emoji: '🔴', count: summary.action_required, active: activeFilter === 'action_required' },
    { value: 'resolved', label: 'Resolved', emoji: '✅', count: summary.resolved, active: activeFilter === 'resolved' },
  ];

  return filters;
}

/**
 * Render the complete notes panel data.
 *
 * @param notes - Sorted notes from storage (already sorted: pinned → priority → time)
 * @param activeFilter - Currently selected category filter
 * @returns Structured panel data ready for the custom post UI
 */
export function renderNotesPanel(
  notes: NoteV2[],
  activeFilter: NoteCategory | 'all' = 'all'
): NotesPanelData {
  const filteredNotes = activeFilter === 'all'
    ? notes
    : notes.filter((n) => n.category === activeFilter);

  const rendered = filteredNotes.map(renderNote);
  const summary = computeSummary(notes); // Summary always uses all notes
  const filters = buildFilters(notes, activeFilter);

  return {
    notes: rendered,
    isEmpty: rendered.length === 0,
    title: '📝 Mod Notes',
    totalCount: notes.length,
    pinnedCount: notes.filter((n) => n.pinned).length,
    filters,
    activeFilter,
    summary,
  };
}

/**
 * Generate an empty state for the notes panel.
 */
export function renderEmptyNotesPanel(): NotesPanelData {
  return {
    notes: [],
    isEmpty: true,
    title: '📝 Mod Notes',
    totalCount: 0,
    pinnedCount: 0,
    filters: buildFilters([], 'all'),
    activeFilter: 'all',
    summary: { info: 0, warning: 0, action_required: 0, resolved: 0, highPriority: 0 },
  };
}

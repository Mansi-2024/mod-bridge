/**
 * ActivityFeedPanel — Server-side renderer for the live mod activity feed.
 *
 * This module provides helper functions to render activity feed data
 * as structured JSON that a Devvit custom post webview can consume.
 * Color-coded by action type, with relative timestamps.
 */

import type { ActivityEntry, ActivityAction } from '../types.js';

// ──────────────────────────────────────────────
// Action Colors & Labels
// ──────────────────────────────────────────────

interface ActionStyle {
  color: string;
  emoji: string;
  label: string;
}

const ACTION_STYLES: Record<ActivityAction, ActionStyle> = {
  claimed: { color: '#22c55e', emoji: '🟢', label: 'Claimed' },
  released: { color: '#eab308', emoji: '🔴', label: 'Released' },
  added_note: { color: '#3b82f6', emoji: '📝', label: 'Added Note' },
  resolved_modmail: { color: '#a855f7', emoji: '✅', label: 'Resolved Modmail' },
};

// ──────────────────────────────────────────────
// Relative Timestamps
// ──────────────────────────────────────────────

/**
 * Format a timestamp as a human-friendly relative time string.
 */
export function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 0) return 'just now';

  const seconds = Math.floor(diff / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;

  return new Date(timestamp).toLocaleDateString();
}

// ──────────────────────────────────────────────
// Rendered Types
// ──────────────────────────────────────────────

export interface RenderedActivityItem {
  id: string;
  modName: string;
  action: ActivityAction;
  actionLabel: string;
  actionEmoji: string;
  actionColor: string;
  target: string;
  targetTitle: string;
  timestamp: number;
  relativeTime: string;
}

export interface ActivityFeedPanelData {
  items: RenderedActivityItem[];
  isEmpty: boolean;
  title: string;
  lastUpdated: string;
}

// ──────────────────────────────────────────────
// Rendering
// ──────────────────────────────────────────────

/**
 * Render a single activity entry into a display-ready format.
 */
export function renderActivityItem(entry: ActivityEntry): RenderedActivityItem {
  const style = ACTION_STYLES[entry.action] ?? ACTION_STYLES.claimed;

  return {
    id: entry.id,
    modName: entry.modName,
    action: entry.action,
    actionLabel: style.label,
    actionEmoji: style.emoji,
    actionColor: style.color,
    target: entry.target,
    targetTitle: entry.targetTitle,
    timestamp: entry.timestamp,
    relativeTime: formatRelativeTime(entry.timestamp),
  };
}

/**
 * Render the complete activity feed panel data.
 *
 * @param entries - Raw activity entries from storage
 * @returns Structured panel data ready for the custom post UI
 */
export function renderActivityFeedPanel(entries: ActivityEntry[]): ActivityFeedPanelData {
  const items = entries.map(renderActivityItem);

  return {
    items,
    isEmpty: items.length === 0,
    title: '📊 Live Mod Activity',
    lastUpdated: items.length > 0
      ? formatRelativeTime(items[0]!.timestamp)
      : 'No activity yet',
  };
}

/**
 * Generate an empty state for the activity feed.
 */
export function renderEmptyActivityFeed(): ActivityFeedPanelData {
  return {
    items: [],
    isEmpty: true,
    title: '📊 Live Mod Activity',
    lastUpdated: 'No activity yet',
  };
}

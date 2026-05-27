/**
 * WorkloadDashboard — Server-side renderer for the mod workload dashboard.
 *
 * Shows each active mod as a card with their claim count, highlights
 * inactive mods (>30min), and displays an alert for unclaimed flagged posts.
 */

import type { WorkloadSnapshot, ModWorkloadEntry } from '../types.js';

// ──────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────

/** Threshold in milliseconds for marking a mod as inactive (30 minutes). */
const INACTIVE_THRESHOLD_MS = 30 * 60 * 1000;

/** Default max claims for the workload bar visualization. */
const DEFAULT_MAX_CLAIMS = 5;

// ──────────────────────────────────────────────
// Rendered Types
// ──────────────────────────────────────────────

export interface RenderedModCard {
  modName: string;
  activeClaims: number;
  claimedPostIds: string[];
  lastSeen: number;
  lastSeenFormatted: string;
  isInactive: boolean;
  workloadPercent: number; // 0–100 for bar visualization
  workloadLabel: string;  // e.g. "3/5 posts"
  statusColor: string;
  statusEmoji: string;
}

export interface WorkloadDashboardData {
  mods: RenderedModCard[];
  isEmpty: boolean;
  title: string;
  totalActiveClaims: number;
  totalActiveMods: number;
  unclaimedFlaggedPosts: number;
  hasUnclaimedFlags: boolean;
  lastUpdated: number;
  lastUpdatedFormatted: string;
  alertBadge: AlertBadge | null;
}

export interface AlertBadge {
  count: number;
  label: string;
  color: string;
  emoji: string;
}

// ──────────────────────────────────────────────
// Time Formatting
// ──────────────────────────────────────────────

function formatLastSeen(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;

  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;

  return new Date(timestamp).toLocaleDateString();
}

// ──────────────────────────────────────────────
// Rendering
// ──────────────────────────────────────────────

/**
 * Render a single mod's workload card.
 */
function renderModCard(
  modName: string,
  entry: ModWorkloadEntry,
  maxClaims: number
): RenderedModCard {
  const now = Date.now();
  const isInactive = (now - entry.lastSeen) > INACTIVE_THRESHOLD_MS;
  const workloadPercent = Math.min(100, Math.round((entry.activeClaims / maxClaims) * 100));

  let statusColor: string;
  let statusEmoji: string;

  if (isInactive) {
    statusColor = '#9ca3af'; // gray
    statusEmoji = '💤';
  } else if (entry.activeClaims >= maxClaims) {
    statusColor = '#ef4444'; // red — at capacity
    statusEmoji = '🔴';
  } else if (entry.activeClaims >= Math.ceil(maxClaims * 0.6)) {
    statusColor = '#f59e0b'; // amber — getting busy
    statusEmoji = '🟡';
  } else {
    statusColor = '#22c55e'; // green — available
    statusEmoji = '🟢';
  }

  return {
    modName,
    activeClaims: entry.activeClaims,
    claimedPostIds: entry.claimedPostIds,
    lastSeen: entry.lastSeen,
    lastSeenFormatted: formatLastSeen(entry.lastSeen),
    isInactive,
    workloadPercent,
    workloadLabel: `${entry.activeClaims}/${maxClaims} posts`,
    statusColor,
    statusEmoji,
  };
}

/**
 * Render the complete workload dashboard data.
 *
 * @param snapshot - Current workload snapshot from storage
 * @param maxClaims - Maximum claims for workload bar (default 5)
 * @returns Structured dashboard data ready for the custom post UI
 */
export function renderWorkloadDashboard(
  snapshot: WorkloadSnapshot,
  maxClaims = DEFAULT_MAX_CLAIMS
): WorkloadDashboardData {
  const modEntries = Object.entries(snapshot.activeMods);

  // Sort: active mods first (by claim count desc), inactive mods last
  const sortedMods = modEntries
    .map(([name, entry]) => renderModCard(name, entry, maxClaims))
    .sort((a, b) => {
      // Active before inactive
      if (a.isInactive !== b.isInactive) return a.isInactive ? 1 : -1;
      // Then by claim count descending
      return b.activeClaims - a.activeClaims;
    });

  const hasUnclaimedFlags = snapshot.unclaimedFlaggedPosts > 0;
  const alertBadge: AlertBadge | null = hasUnclaimedFlags
    ? {
        count: snapshot.unclaimedFlaggedPosts,
        label: `${snapshot.unclaimedFlaggedPosts} unclaimed flagged post${snapshot.unclaimedFlaggedPosts === 1 ? '' : 's'}`,
        color: '#ef4444',
        emoji: '🚨',
      }
    : null;

  return {
    mods: sortedMods,
    isEmpty: sortedMods.length === 0,
    title: '📈 Mod Workload',
    totalActiveClaims: snapshot.totalActiveClaims,
    totalActiveMods: modEntries.length,
    unclaimedFlaggedPosts: snapshot.unclaimedFlaggedPosts,
    hasUnclaimedFlags,
    lastUpdated: snapshot.lastUpdated,
    lastUpdatedFormatted: snapshot.lastUpdated > 0
      ? formatLastSeen(snapshot.lastUpdated)
      : 'Never',
    alertBadge,
  };
}

/**
 * Generate an empty state for the workload dashboard.
 */
export function renderEmptyDashboard(): WorkloadDashboardData {
  return {
    mods: [],
    isEmpty: true,
    title: '📈 Mod Workload',
    totalActiveClaims: 0,
    totalActiveMods: 0,
    unclaimedFlaggedPosts: 0,
    hasUnclaimedFlags: false,
    lastUpdated: 0,
    lastUpdatedFormatted: 'Never',
    alertBadge: null,
  };
}

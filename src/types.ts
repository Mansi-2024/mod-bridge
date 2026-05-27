// ──────────────────────────────────────────────
// Activity Feed
// ──────────────────────────────────────────────

export type ActivityAction =
  | 'claimed'
  | 'released'
  | 'added_note'
  | 'resolved_modmail';

export interface ActivityEntry {
  id: string;
  modName: string;
  action: ActivityAction;
  target: string; // postId or conversationId
  targetTitle: string; // human-readable label
  timestamp: number;
}

// ──────────────────────────────────────────────
// Notes V2
// ──────────────────────────────────────────────

export type NoteCategory = 'info' | 'warning' | 'action_required' | 'resolved';
export type NotePriority = 'low' | 'medium' | 'high';

export interface NoteV2 {
  id: string;
  text: string;
  author: string;
  timestamp: number;
  category: NoteCategory;
  priority: NotePriority;
  pinned: boolean;
}

/** Fields that can be updated after creation. */
export interface NoteV2Update {
  category?: NoteCategory;
  priority?: NotePriority;
  pinned?: boolean;
  text?: string;
}

/** Shape of legacy V1 notes stored under `note:{postId}`. */
export interface NoteV1 {
  text: string;
  author: string;
  timestamp: number;
}

// ──────────────────────────────────────────────
// Workload Dashboard
// ──────────────────────────────────────────────

export interface ModWorkloadEntry {
  activeClaims: number;
  claimedPostIds: string[];
  lastSeen: number;
}

export interface WorkloadSnapshot {
  lastUpdated: number;
  activeMods: Record<string, ModWorkloadEntry>;
  totalActiveClaims: number;
  unclaimedFlaggedPosts: number;
}

// ──────────────────────────────────────────────
// Presence (Claim / Release)
// ──────────────────────────────────────────────

export interface PresenceData {
  modName: string;
  claimedAt: number;
}

// ──────────────────────────────────────────────
// Modmail Triage
// ──────────────────────────────────────────────

export type ModmailCategory =
  | 'spam'
  | 'harassment'
  | 'appeal'
  | 'question'
  | 'other';

export interface ModmailData {
  category?: ModmailCategory;
  resolvedBy?: string;
  resolvedAt?: number;
}

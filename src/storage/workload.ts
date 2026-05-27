import { redis } from '@devvit/web/server';
import type { PresenceData, WorkloadSnapshot, ModWorkloadEntry } from '../types.js';
import { hasHighPriorityFlag } from './notesV2.js';

const PRESENCE_PREFIX = 'presence:';
const WORKLOAD_KEY = 'workload_snapshot';
const PRESENCE_INDEX_KEY = 'presence_index'; // sorted set: member=postId, score=claimedAt

// ──────────────────────────────────────────────
// Presence (Claim / Release)
// ──────────────────────────────────────────────

/**
 * Claim a post for a moderator.
 * Sets presence data and updates the workload snapshot.
 */
export async function claimPost(postId: string, modName: string): Promise<PresenceData> {
  const presence: PresenceData = {
    modName,
    claimedAt: Date.now(),
  };

  await redis.set(`${PRESENCE_PREFIX}${postId}`, JSON.stringify(presence));

  // Track in the presence index for efficient scanning
  await redis.zAdd(PRESENCE_INDEX_KEY, { member: postId, score: presence.claimedAt });

  // Recompute workload
  await updateWorkloadSnapshot();

  return presence;
}

/**
 * Release a post claim.
 */
export async function releasePost(postId: string, _modName: string): Promise<void> {
  await redis.del(`${PRESENCE_PREFIX}${postId}`);
  await redis.zRem(PRESENCE_INDEX_KEY, [postId]);

  // Recompute workload
  await updateWorkloadSnapshot();
}

/**
 * Get the current presence (claim) info for a post.
 */
export async function getPresence(postId: string): Promise<PresenceData | null> {
  try {
    const raw = await redis.get(`${PRESENCE_PREFIX}${postId}`);
    if (!raw) return null;
    return JSON.parse(raw) as PresenceData;
  } catch {
    return null;
  }
}

/**
 * Check if a post is currently claimed by a specific mod.
 */
export async function isClaimedBy(postId: string, modName: string): Promise<boolean> {
  const presence = await getPresence(postId);
  return presence?.modName === modName;
}

// ──────────────────────────────────────────────
// Workload Snapshot
// ──────────────────────────────────────────────

/**
 * Get all currently claimed post IDs from the presence index.
 */
async function getAllClaimedPostIds(): Promise<string[]> {
  try {
    const results = await redis.zRange(PRESENCE_INDEX_KEY, 0, -1, { by: 'rank' });
    return results.map((r) => r.member);
  } catch {
    return [];
  }
}

/**
 * Recompute the workload snapshot from all active presence entries.
 * Called on every claim/release event.
 */
export async function updateWorkloadSnapshot(): Promise<WorkloadSnapshot> {
  try {
    const claimedPostIds = await getAllClaimedPostIds();
    const activeMods: Record<string, ModWorkloadEntry> = {};
    let totalActiveClaims = 0;
    let unclaimedFlaggedPosts = 0;

    // Build mod → claims map
    for (const postId of claimedPostIds) {
      const presence = await getPresence(postId);
      if (!presence) {
        // Stale index entry — clean up
        await redis.zRem(PRESENCE_INDEX_KEY, [postId]);
        continue;
      }

      totalActiveClaims++;
      const mod = presence.modName;

      if (!activeMods[mod]) {
        activeMods[mod] = {
          activeClaims: 0,
          claimedPostIds: [],
          lastSeen: presence.claimedAt,
        };
      }

      const modEntry = activeMods[mod]!;
      modEntry.activeClaims++;
      modEntry.claimedPostIds.push(postId);
      modEntry.lastSeen = Math.max(modEntry.lastSeen, presence.claimedAt);
    }

    // Check for unclaimed posts with high-priority flags
    // We check recent notes keys — this is a best-effort scan
    // In practice, we'd need a separate index of flagged posts
    // For now, we track it via a separate sorted set
    unclaimedFlaggedPosts = await countUnclaimedFlaggedPosts(claimedPostIds);

    const snapshot: WorkloadSnapshot = {
      lastUpdated: Date.now(),
      activeMods,
      totalActiveClaims,
      unclaimedFlaggedPosts,
    };

    await redis.set(WORKLOAD_KEY, JSON.stringify(snapshot));
    return snapshot;
  } catch (error) {
    console.error('Failed to update workload snapshot:', error);
    // Return a safe default
    return {
      lastUpdated: Date.now(),
      activeMods: {},
      totalActiveClaims: 0,
      unclaimedFlaggedPosts: 0,
    };
  }
}

/**
 * Get the current workload snapshot.
 */
export async function getWorkloadSnapshot(): Promise<WorkloadSnapshot> {
  try {
    const raw = await redis.get(WORKLOAD_KEY);
    if (!raw) {
      return {
        lastUpdated: 0,
        activeMods: {},
        totalActiveClaims: 0,
        unclaimedFlaggedPosts: 0,
      };
    }
    return JSON.parse(raw) as WorkloadSnapshot;
  } catch {
    return {
      lastUpdated: 0,
      activeMods: {},
      totalActiveClaims: 0,
      unclaimedFlaggedPosts: 0,
    };
  }
}

// ──────────────────────────────────────────────
// Flagged Posts Tracking
// ──────────────────────────────────────────────

const FLAGGED_POSTS_KEY = 'flagged_posts'; // sorted set: member=postId, score=timestamp

/**
 * Mark a post as flagged (has high-priority action-required note).
 */
export async function markPostFlagged(postId: string): Promise<void> {
  await redis.zAdd(FLAGGED_POSTS_KEY, { member: postId, score: Date.now() });
}

/**
 * Unmark a post as flagged.
 */
export async function unmarkPostFlagged(postId: string): Promise<void> {
  try {
    await redis.zRem(FLAGGED_POSTS_KEY, [postId]);
  } catch {
    // Ignore — may not exist
  }
}

/**
 * Count how many flagged posts are not currently claimed.
 */
async function countUnclaimedFlaggedPosts(claimedPostIds: string[]): Promise<number> {
  try {
    const flaggedResults = await redis.zRange(FLAGGED_POSTS_KEY, 0, -1, { by: 'rank' });
    const claimedSet = new Set(claimedPostIds);

    let count = 0;
    for (const entry of flaggedResults) {
      if (!claimedSet.has(entry.member)) {
        // Double-check the post still has a high-priority flag
        const stillFlagged = await hasHighPriorityFlag(entry.member);
        if (stillFlagged) {
          count++;
        } else {
          // Clean up stale flag
          await redis.zRem(FLAGGED_POSTS_KEY, [entry.member]);
        }
      }
    }
    return count;
  } catch {
    return 0;
  }
}

import { redis } from '@devvit/web/server';
import type { ActivityEntry } from '../types.js';

const ACTIVITY_FEED_KEY = 'activity_feed';
const MAX_FEED_SIZE = 50;

/**
 * Generate a unique ID for an activity entry.
 * Uses timestamp + random suffix to avoid collisions.
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Log a new activity entry to the feed.
 * Prepends the entry and trims the array to MAX_FEED_SIZE.
 */
export async function logActivity(
  entry: Omit<ActivityEntry, 'id' | 'timestamp'>
): Promise<void> {
  try {
    const fullEntry: ActivityEntry = {
      ...entry,
      id: generateId(),
      timestamp: Date.now(),
    };

    const raw = await redis.get(ACTIVITY_FEED_KEY);
    let feed: ActivityEntry[] = [];

    if (raw) {
      try {
        feed = JSON.parse(raw) as ActivityEntry[];
      } catch {
        // Corrupted data — start fresh
        feed = [];
      }
    }

    // Prepend new entry
    feed.unshift(fullEntry);

    // Trim to max size
    if (feed.length > MAX_FEED_SIZE) {
      feed = feed.slice(0, MAX_FEED_SIZE);
    }

    await redis.set(ACTIVITY_FEED_KEY, JSON.stringify(feed));
  } catch (error) {
    console.error('Failed to log activity:', error);
    // Swallow error — activity logging should never break the caller
  }
}

/**
 * Retrieve the most recent activity entries.
 * @param limit Number of entries to return (default 20, max 50)
 */
export async function getActivityFeed(limit = 20): Promise<ActivityEntry[]> {
  try {
    const raw = await redis.get(ACTIVITY_FEED_KEY);
    if (!raw) return [];

    const feed = JSON.parse(raw) as ActivityEntry[];
    const safeLimit = Math.min(Math.max(1, limit), MAX_FEED_SIZE);
    return feed.slice(0, safeLimit);
  } catch (error) {
    console.error('Failed to read activity feed:', error);
    return [];
  }
}

/**
 * Clear the entire activity feed. Dev/debug utility.
 */
export async function clearActivityFeed(): Promise<void> {
  try {
    await redis.del(ACTIVITY_FEED_KEY);
  } catch (error) {
    console.error('Failed to clear activity feed:', error);
  }
}

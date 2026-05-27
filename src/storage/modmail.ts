import { redis } from '@devvit/web/server';
import type { ModmailData, ModmailCategory } from '../types.js';

const MODMAIL_PREFIX = 'modmail:';
const MODMAIL_INDEX_KEY = 'modmail_index'; // sorted set: member=conversationId, score=timestamp

/**
 * Store or update the category for a modmail conversation.
 */
export async function categorizeModmail(
  conversationId: string,
  category: ModmailCategory
): Promise<ModmailData> {
  const existing = await getModmailData(conversationId);
  const data: ModmailData = {
    ...existing,
    category,
  };

  await redis.set(`${MODMAIL_PREFIX}${conversationId}`, JSON.stringify(data));
  await redis.zAdd(MODMAIL_INDEX_KEY, { member: conversationId, score: Date.now() });

  return data;
}

/**
 * Mark a modmail conversation as resolved.
 */
export async function resolveModmail(
  conversationId: string,
  modName: string
): Promise<ModmailData> {
  const existing = await getModmailData(conversationId);
  const data: ModmailData = {
    ...existing,
    resolvedBy: modName,
    resolvedAt: Date.now(),
  };

  await redis.set(`${MODMAIL_PREFIX}${conversationId}`, JSON.stringify(data));

  return data;
}

/**
 * Get modmail data for a conversation.
 */
export async function getModmailData(conversationId: string): Promise<ModmailData> {
  try {
    const raw = await redis.get(`${MODMAIL_PREFIX}${conversationId}`);
    if (!raw) return {};
    return JSON.parse(raw) as ModmailData;
  } catch {
    return {};
  }
}

/**
 * Get all tracked modmail conversation IDs (most recent first).
 * Returns up to `limit` entries.
 */
export async function getModmailIndex(limit = 50): Promise<string[]> {
  try {
    // Get in reverse order (most recent first) using zRange with reverse
    const results = await redis.zRange(MODMAIL_INDEX_KEY, 0, limit - 1, {
      reverse: true,
      by: 'rank',
    });
    return results.map((r) => r.member);
  } catch {
    return [];
  }
}

/**
 * Track a new modmail conversation in the index.
 */
export async function indexModmail(conversationId: string): Promise<void> {
  await redis.zAdd(MODMAIL_INDEX_KEY, { member: conversationId, score: Date.now() });
}

/**
 * Clear modmail index. Dev/debug utility.
 */
export async function clearModmailIndex(): Promise<void> {
  try {
    await redis.del(MODMAIL_INDEX_KEY);
  } catch (error) {
    console.error('Failed to clear modmail index:', error);
  }
}

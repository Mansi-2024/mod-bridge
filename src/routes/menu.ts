import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import type { MenuItemRequest, UiResponse } from '@devvit/web/shared';
import { claimPost, releasePost, getPresence, isClaimedBy, getWorkloadSnapshot } from '../storage/workload.js';
import { logActivity, getActivityFeed } from '../storage/activityFeed.js';
import { clearNotes } from '../storage/notesV2.js';
import { clearModmailIndex } from '../storage/modmail.js';
import { renderActivityFeedPanel } from '../components/ActivityFeedPanel.js';
import { renderWorkloadDashboard } from '../components/WorkloadDashboard.js';

export const menu = new Hono();

// ──────────────────────────────────────────────
// 🟢 Claim Post
// ──────────────────────────────────────────────
menu.post('/claim-post', async (c) => {
  const input = await c.req.json<MenuItemRequest>();
  const modName = context.username ?? 'unknown_mod';
  const postId = input.targetId;

  // Check if already claimed
  const existing = await getPresence(postId);
  if (existing) {
    if (existing.modName === modName) {
      return c.json<UiResponse>({
        showToast: `You already have this post claimed.`,
      });
    }
    return c.json<UiResponse>({
      showToast: `This post is already claimed by u/${existing.modName}.`,
    });
  }

  await claimPost(postId, modName);
  await logActivity({
    modName,
    action: 'claimed',
    target: postId,
    targetTitle: `Post ${postId}`,
  });

  return c.json<UiResponse>({
    showToast: { text: `✅ You claimed this post.`, appearance: 'success' },
  });
});

// ──────────────────────────────────────────────
// 🔴 Release Post
// ──────────────────────────────────────────────
menu.post('/release-post', async (c) => {
  const input = await c.req.json<MenuItemRequest>();
  const modName = context.username ?? 'unknown_mod';
  const postId = input.targetId;

  const isMine = await isClaimedBy(postId, modName);
  if (!isMine) {
    return c.json<UiResponse>({
      showToast: `You don't have a claim on this post.`,
    });
  }

  await releasePost(postId, modName);
  await logActivity({
    modName,
    action: 'released',
    target: postId,
    targetTitle: `Post ${postId}`,
  });

  return c.json<UiResponse>({
    showToast: { text: `🔴 Post released.`, appearance: 'success' },
  });
});

// MODIFIED: Bug 1 — Add Note form carries postId via form field (defaultValue),
// since 'data' in showForm only pre-populates field defaults and isn't sent
// back automatically with the submission unless it's an actual form field.
// ──────────────────────────────────────────────
// 📝 Add Note — shows the add-note form
// ──────────────────────────────────────────────
menu.post('/add-note', async (c) => {
  const input = await c.req.json<MenuItemRequest>();
  const postId = input.targetId;

  return c.json<UiResponse>({
    showForm: {
      name: 'addNote',
      form: {
        title: '📝 Add Mod Note',
        description: 'Add an internal note visible to other moderators.',
        fields: [
          {
            type: 'paragraph',
            name: 'text',
            label: 'Note',
            required: true,
          },
          {
            // postId is passed as a hidden carrier field.
            // defaultValue is set from data: { postId } so it is sent back on submit.
            type: 'string',
            name: 'postId',
            label: 'Post ID (do not edit)',
            defaultValue: postId,
            disabled: true,
          },
        ],
      },
      data: { postId },
    },
  });
});

// MODIFIED: New Feature — Smart Conflict Detection.
// When another mod has already claimed the post, show a warning form
// before the normal mod panel. The warning uses the modPanel form name
// so submission is handled by the existing mod-panel-submit handler.
// ──────────────────────────────────────────────
// 🛡 Mod Panel — shows combined panel form with conflict detection
// ──────────────────────────────────────────────
menu.post('/mod-panel', async (c) => {
  const input = await c.req.json<MenuItemRequest>();
  const postId = input.targetId;
  const currentUser = context.username ?? 'unknown_mod';

  // Carrier field shared by all form variants: sends postId back with submission.
  // 'data' alone doesn't return in the body — only actual form fields do.
  const postIdField = {
    type: 'string' as const,
    name: 'postId',
    label: 'Post ID (internal)',
    defaultValue: postId,
    disabled: true,
  };

  try {
    const presence = await getPresence(postId);

    // Conflict Detection: another mod has claimed this post
    if (presence && presence.modName !== currentUser) {
      const minutesAgo = Math.floor((Date.now() - presence.claimedAt) / 60000);
      const timeLabel = minutesAgo < 1 ? 'just now' : `${minutesAgo} min ago`;

      return c.json<UiResponse>({
        showForm: {
          name: 'modPanel',
          form: {
            title: '⚠️ Conflict Detected',
            description: `u/${presence.modName} is already reviewing this post (${timeLabel}).\nClaiming this post may cause duplicate moderation actions.`,
            fields: [
              {
                type: 'select',
                name: 'action',
                label: 'What would you like to do?',
                options: [
                  { label: 'Back Off (Recommended)', value: 'back_off' },
                  { label: 'Claim Anyway', value: 'claim_anyway' },
                ],
              },
              postIdField,
            ],
          },
          data: { postId, conflictWith: presence.modName },
        },
      });
    }

    // Normal path: no conflict
    const statusText = presence
      ? `Currently claimed by you since ${new Date(presence.claimedAt).toLocaleString()}`
      : 'Not currently claimed';

    return c.json<UiResponse>({
      showForm: {
        name: 'modPanel',
        form: {
          title: '🛡 Mod Panel',
          description: statusText,
          fields: [
            {
              type: 'select',
              name: 'action',
              label: 'Quick Action',
              options: [
                { label: 'View Notes', value: 'view_notes' },
                { label: 'View Activity Feed', value: 'view_activity' },
                { label: 'View Workload Dashboard', value: 'view_workload' },
              ],
            },
            postIdField,
          ],
        },
        data: { postId },
      },
    });
  } catch (error) {
    console.error('[mod-bridge] Mod Panel error:', error);
    return c.json<UiResponse>({
      showToast: 'Failed to load Mod Panel.',
    });
  }
});

// ──────────────────────────────────────────────
// 📬 Modmail Triage
// ──────────────────────────────────────────────
menu.post('/modmail-triage', async (c) => {
  return c.json<UiResponse>({
    showForm: {
      name: 'modmailTriage',
      form: {
        title: '📬 Modmail Triage',
        description: 'View and manage categorized modmail threads.',
        fields: [
          {
            type: 'string',
            name: 'conversationId',
            label: 'Conversation ID',
            helpText: 'Enter a modmail conversation ID to view its status.',
          },
        ],
      },
    },
  });
});

// ──────────────────────────────────────────────
// 🗑️ Clear Notes
// ──────────────────────────────────────────────
menu.post('/clear-notes', async (c) => {
  const input = await c.req.json<MenuItemRequest>();
  const postId = input.targetId;

  await clearNotes(postId);

  return c.json<UiResponse>({
    showToast: { text: `🗑️ All notes cleared for this post.`, appearance: 'success' },
  });
});

// ──────────────────────────────────────────────
// 🗑️ Clear Modmail Index (Dev tool)
// ──────────────────────────────────────────────
menu.post('/clear-modmail', async (c) => {
  await clearModmailIndex();

  return c.json<UiResponse>({
    showToast: { text: `🗑️ Modmail index cleared.`, appearance: 'success' },
  });
});

// ──────────────────────────────────────────────
// 🏷️ Categorize Modmail
// ──────────────────────────────────────────────
menu.post('/categorize-modmail', async (c) => {
  return c.json<UiResponse>({
    showForm: {
      name: 'categorizeModmail',
      form: {
        title: '🏷️ Categorize Modmail',
        description: 'Set a category for a modmail conversation.',
        fields: [
          {
            type: 'string',
            name: 'conversationId',
            label: 'Conversation ID',
            required: true,
          },
          {
            type: 'select',
            name: 'category',
            label: 'Category',
            options: [
              { label: '🚫 Spam', value: 'spam' },
              { label: '⚠️ Harassment', value: 'harassment' },
              { label: '🔄 Appeal', value: 'appeal' },
              { label: '❓ Question', value: 'question' },
              { label: '📝 Other', value: 'other' },
            ],
            required: true,
          },
        ],
      },
    },
  });
});

// ──────────────────────────────────────────────
// ✅ Resolve Modmail
// ──────────────────────────────────────────────
menu.post('/resolve-modmail', async (c) => {
  return c.json<UiResponse>({
    showForm: {
      name: 'resolveModmail',
      form: {
        title: '✅ Resolve Modmail',
        description: 'Mark a modmail conversation as resolved.',
        fields: [
          {
            type: 'string',
            name: 'conversationId',
            label: 'Conversation ID',
            required: true,
          },
        ],
      },
    },
  });
});

// ──────────────────────────────────────────────
// 📊 Activity Feed — shows recent mod actions
// ──────────────────────────────────────────────
menu.post('/activity-feed', async (c) => {
  await c.req.json<MenuItemRequest>();
  const feed = await getActivityFeed(20);
  const panel = renderActivityFeedPanel(feed);

  if (panel.isEmpty) {
    return c.json<UiResponse>({
      showToast: '📊 No recent mod activity.',
    });
  }

  const lines: string[] = [];
  lines.push(`Last updated: ${panel.lastUpdated}`);
  lines.push('');
  for (const item of panel.items.slice(0, 15)) {
    lines.push(`${item.actionEmoji} u/${item.modName} ${item.actionLabel.toLowerCase()} ${item.targetTitle} — ${item.relativeTime}`);
  }
  if (panel.items.length > 15) {
    lines.push(`\n... and ${panel.items.length - 15} more actions`);
  }

  return c.json<UiResponse>({
    showForm: {
      name: 'viewActivity',
      form: {
        title: '📊 Live Mod Activity',
        description: lines.join('\n'),
        fields: [],
      },
    },
  });
});

// MODIFIED: Bug 3 — Workload Dashboard formatting.
// Replaced raw post IDs ("t3_1tmdc1h") with "Post: [shortened ID]".
// Cleaned up "last seen" display. Each mod on its own line, clearly separated.
// Header shows total active claims.
// ──────────────────────────────────────────────
// 📈 Mod Workload — shows team workload summary
// ──────────────────────────────────────────────
menu.post('/mod-workload', async (c) => {
  await c.req.json<MenuItemRequest>();
  const snapshot = await getWorkloadSnapshot();
  const dashboard = renderWorkloadDashboard(snapshot);

  if (dashboard.isEmpty) {
    return c.json<UiResponse>({
      showToast: '📈 No active mod claims right now.',
    });
  }

  const lines: string[] = [];
  // Header line with totals
  lines.push(`${dashboard.totalActiveMods} active mod${dashboard.totalActiveMods === 1 ? '' : 's'}, ${dashboard.totalActiveClaims} total claim${dashboard.totalActiveClaims === 1 ? '' : 's'}`);
  if (dashboard.alertBadge) {
    lines.push(`${dashboard.alertBadge.emoji} ${dashboard.alertBadge.label}`);
  }
  lines.push('─────────────────────');

  for (const mod of dashboard.mods) {
    const inactiveTag = mod.isInactive ? ' (inactive 💤)' : '';
    // Format "last seen" as clean relative time
    const lastSeenClean = formatLastSeenClean(mod.lastSeen);
    lines.push(`${mod.statusEmoji} u/${mod.modName}${inactiveTag}`);
    lines.push(`   ${mod.workloadLabel} · last seen ${lastSeenClean}`);
    if (mod.claimedPostIds.length > 0) {
      // Replace raw thing IDs like "t3_1tmdc1h" with "Post: 1tmdc1h"
      const cleanPosts = mod.claimedPostIds.slice(0, 5).map((id: string) => {
        const short = id.startsWith('t3_') ? id.slice(3) : id;
        return `Post: ${short}`;
      });
      lines.push(`   ${cleanPosts.join(', ')}${mod.claimedPostIds.length > 5 ? '…' : ''}`);
    }
    lines.push('');
  }

  return c.json<UiResponse>({
    showForm: {
      name: 'viewWorkload',
      form: {
        title: '📈 Mod Workload Dashboard',
        description: lines.join('\n'),
        fields: [],
      },
    },
  });
});

// Helper for Bug 3: clean relative time formatting
function formatLastSeenClean(timestamp: number): string {
  const now = Date.now();
  const diffMs = now - timestamp;
  if (diffMs < 60_000) return 'just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

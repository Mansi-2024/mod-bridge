import { Hono } from 'hono';
import { redis, context } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';
import { getWorkloadSnapshot } from '../storage/workload.js';
import { logActivity, getActivityFeed } from '../storage/activityFeed.js';
import { categorizeModmail, resolveModmail, getModmailData } from '../storage/modmail.js';
import type { ModmailCategory } from '../types.js';
import { renderWorkloadDashboard } from '../components/WorkloadDashboard.js';
import { renderActivityFeedPanel } from '../components/ActivityFeedPanel.js';

export const forms = new Hono();

// MODIFIED: Bug 1 — Add Note uses context.postId, stores in notes:{postId}
// as a simple JSON array. Receives {text} from form fields and {postId} from form data.
// ──────────────────────────────────────────────
// 📝 Add Note — form submission
// ──────────────────────────────────────────────
interface AddNoteSubmission {
  text: string;
  postId: string;
}

forms.post('/add-note-submit', async (c) => {
  try {
    const input = await c.req.json<AddNoteSubmission>();
    const modName = context.username ?? 'unknown_mod';
    const postId = input.postId || context.postId;
    const noteText = input.text;

    if (!noteText) {
      return c.json<UiResponse>({
        showToast: 'Failed to add note',
      });
    }

    if (!postId) {
      return c.json<UiResponse>({
        showToast: 'Failed to add note',
      });
    }

    // Read existing notes from Redis
    const redisKey = `notes:${postId}`;
    let notes: Array<{ text: string; author: string; timestamp: number }> = [];
    try {
      const raw = await redis.get(redisKey);
      if (raw) {
        notes = JSON.parse(raw);
      }
    } catch {
      notes = [];
    }

    // Add the new note
    notes.push({
      text: noteText,
      author: modName,
      timestamp: Date.now(),
    });

    // Store back
    await redis.set(redisKey, JSON.stringify(notes));

    await logActivity({
      modName,
      action: 'added_note',
      target: postId,
      targetTitle: `Post ${postId}`,
    });

    return c.json<UiResponse>({
      showToast: { text: 'Note added successfully', appearance: 'success' },
    });
  } catch (error) {
    console.error('[mod-bridge] Add note error:', error);
    return c.json<UiResponse>({
      showToast: 'Failed to add note',
    });
  }
});

// MODIFIED: Conflict Detection handling + Bug 2 View Notes fix.
// 'back_off' → toast and exit. 'claim_anyway' → show normal mod panel.
// 'view_notes' → reads from notes:{postId} and formats each note.
// ──────────────────────────────────────────────
// 🛡 Mod Panel — form submission (action dispatch)
// ──────────────────────────────────────────────
interface ModPanelSubmission {
  action: string[];
  postId: string;
  conflictWith?: string;
}

forms.post('/mod-panel-submit', async (c) => {
  const input = await c.req.json<ModPanelSubmission>();
  const action = Array.isArray(input.action) ? input.action[0] : input.action;
  const postId = input.postId || context.postId || '';

  switch (action) {
    // ── Conflict Detection responses ──
    case 'back_off': {
      const otherMod = input.conflictWith ?? 'another mod';
      return c.json<UiResponse>({
        showToast: { text: `Good call. Leaving it to u/${otherMod}.`, appearance: 'success' },
      });
    }

    case 'claim_anyway': {
      // Don't auto-claim. Just show the normal Mod Panel so they can proceed.
      return c.json<UiResponse>({
        showForm: {
          name: 'modPanel',
          form: {
            title: '🛡 Mod Panel',
            description: 'Proceeding despite conflict. Use Claim Post from the menu to claim.',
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
              {
                type: 'string' as const,
                name: 'postId',
                label: 'Post ID (internal)',
                defaultValue: postId,
                disabled: true,
              },
            ],
          },
          data: { postId },
        },
      });
    }

    // ── Bug 2: View Notes — read from notes:{postId} ──
    case 'view_notes': {
      try {
        const redisKey = `notes:${postId}`;
        const raw = await redis.get(redisKey);

        if (!raw) {
          return c.json<UiResponse>({
            showToast: 'No notes found for this post',
          });
        }

        const notes: Array<{ text: string; author: string; timestamp: number }> = JSON.parse(raw);

        if (notes.length === 0) {
          return c.json<UiResponse>({
            showToast: 'No notes found for this post',
          });
        }

        // Format each note as: "[author] at [time]: [text]"
        const lines: string[] = [];
        lines.push(`📝 ${notes.length} note${notes.length === 1 ? '' : 's'}`);
        lines.push('─────────────────────');
        for (const note of notes) {
          const time = new Date(note.timestamp).toLocaleString();
          lines.push(`[${note.author}] at ${time}: ${note.text}`);
        }

        return c.json<UiResponse>({
          showForm: {
            name: 'viewNotes',
            form: {
              title: `📝 Notes — Post ${postId}`,
              description: lines.join('\n'),
              fields: [],
            },
          },
        });
      } catch (error) {
        console.error('[mod-bridge] View notes error:', error);
        return c.json<UiResponse>({
          showToast: 'No notes found for this post',
        });
      }
    }

    case 'view_activity': {
      const feed = await getActivityFeed(20);
      const panel = renderActivityFeedPanel(feed);

      if (panel.isEmpty) {
        return c.json<UiResponse>({
          showToast: '📊 No recent mod activity yet.',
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
    }

    case 'view_workload': {
      const snapshot = await getWorkloadSnapshot();
      const dashboard = renderWorkloadDashboard(snapshot);

      if (dashboard.isEmpty) {
        return c.json<UiResponse>({
          showToast: '📈 No active mod claims right now.',
        });
      }

      const lines: string[] = [];
      lines.push(`${dashboard.totalActiveMods} active mod${dashboard.totalActiveMods === 1 ? '' : 's'}, ${dashboard.totalActiveClaims} total claim${dashboard.totalActiveClaims === 1 ? '' : 's'}`);
      if (dashboard.alertBadge) {
        lines.push(`${dashboard.alertBadge.emoji} ${dashboard.alertBadge.label}`);
      }
      lines.push('');

      for (const mod of dashboard.mods) {
        const inactiveTag = mod.isInactive ? ' (inactive 💤)' : '';
        lines.push(`${mod.statusEmoji} u/${mod.modName}${inactiveTag}`);
        lines.push(`   ${mod.workloadLabel} · last seen ${mod.lastSeenFormatted}`);
        if (mod.claimedPostIds.length > 0) {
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
    }

    default:
      return c.json<UiResponse>({
        showToast: 'No action selected.',
      });
  }
});

// ──────────────────────────────────────────────
// 📬 Modmail Triage — form submission
// ──────────────────────────────────────────────
interface ModmailTriageSubmission {
  conversationId: string;
}

forms.post('/modmail-triage-submit', async (c) => {
  const input = await c.req.json<ModmailTriageSubmission>();
  const conversationId = input.conversationId;

  if (!conversationId) {
    return c.json<UiResponse>({
      showToast: 'Conversation ID is required.',
    });
  }

  const data = await getModmailData(conversationId);
  const status = data.resolvedBy
    ? `Resolved by u/${data.resolvedBy}`
    : data.category
      ? `Category: ${data.category}`
      : 'Not yet categorized';

  return c.json<UiResponse>({
    showToast: `📬 ${conversationId}: ${status}`,
  });
});

// ──────────────────────────────────────────────
// 🏷️ Categorize Modmail — form submission
// ──────────────────────────────────────────────
interface CategorizeModmailSubmission {
  conversationId: string;
  category: string[];
}

forms.post('/categorize-modmail-submit', async (c) => {
  const input = await c.req.json<CategorizeModmailSubmission>();
  const conversationId = input.conversationId;
  const category = (Array.isArray(input.category) ? input.category[0] : input.category) as ModmailCategory | undefined;

  if (!conversationId || !category) {
    return c.json<UiResponse>({
      showToast: 'Conversation ID and category are required.',
    });
  }

  await categorizeModmail(conversationId, category);

  return c.json<UiResponse>({
    showToast: { text: `🏷️ Modmail categorized as "${category}".`, appearance: 'success' },
  });
});

// ──────────────────────────────────────────────
// ✅ Resolve Modmail — form submission
// ──────────────────────────────────────────────
interface ResolveModmailSubmission {
  conversationId: string;
}

forms.post('/resolve-modmail-submit', async (c) => {
  const input = await c.req.json<ResolveModmailSubmission>();
  const modName = context.username ?? 'unknown_mod';
  const conversationId = input.conversationId;

  if (!conversationId) {
    return c.json<UiResponse>({
      showToast: 'Conversation ID is required.',
    });
  }

  await resolveModmail(conversationId, modName);
  await logActivity({
    modName,
    action: 'resolved_modmail',
    target: conversationId,
    targetTitle: `Modmail ${conversationId}`,
  });

  return c.json<UiResponse>({
    showToast: { text: `✅ Modmail resolved.`, appearance: 'success' },
  });
});

// ──────────────────────────────────────────────
// Template stubs (from original "Mop" template)
// ──────────────────────────────────────────────
forms.post('/mop-comment-submit', async (c) => {
  return c.json<UiResponse>({
    showToast: 'Mop comment action is not configured.',
  });
});

forms.post('/mop-post-submit', async (c) => {
  return c.json<UiResponse>({
    showToast: 'Mop post action is not configured.',
  });
});

forms.post('/setup-gemini-submit', async (c) => {
  return c.json<UiResponse>({
    showToast: 'Gemini setup is not configured.',
  });
});

// ──────────────────────────────────────────────
// Display form dismiss handlers
// These fire when a user dismisses a read-only display form
// ──────────────────────────────────────────────
forms.post('/view-workload-dismiss', async (c) => {
  return c.json<UiResponse>({
    showToast: { text: '📈 Workload dashboard closed.', appearance: 'success' },
  });
});

forms.post('/view-activity-dismiss', async (c) => {
  return c.json<UiResponse>({
    showToast: { text: '📊 Activity feed closed.', appearance: 'success' },
  });
});

forms.post('/view-notes-dismiss', async (c) => {
  return c.json<UiResponse>({
    showToast: { text: '📝 Notes view closed.', appearance: 'success' },
  });
});

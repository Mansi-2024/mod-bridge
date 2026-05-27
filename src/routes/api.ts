import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import { getActivityFeed } from '../storage/activityFeed.js';
import { getNotes, getNotesByCategory, addNote, updateNote, deleteNote } from '../storage/notesV2.js';
import { getWorkloadSnapshot, getPresence, claimPost, releasePost } from '../storage/workload.js';
import { markPostFlagged } from '../storage/workload.js';
import { logActivity } from '../storage/activityFeed.js';
import type { NoteCategory, NotePriority } from '../types.js';

export const api = new Hono();

// ──────────────────────────────────────────────
// Activity Feed
// ──────────────────────────────────────────────

api.get('/activity-feed', async (c) => {
  const limitParam = c.req.query('limit');
  const limit = limitParam ? parseInt(limitParam, 10) : 20;
  const feed = await getActivityFeed(limit);
  return c.json({ success: true, data: feed });
});

// ──────────────────────────────────────────────
// Notes
// ──────────────────────────────────────────────

api.get('/notes/:postId', async (c) => {
  const postId = c.req.param('postId');
  const categoryFilter = c.req.query('category') as NoteCategory | undefined;

  const notes = categoryFilter
    ? await getNotesByCategory(postId, categoryFilter)
    : await getNotes(postId);

  return c.json({ success: true, data: notes });
});

api.post('/notes/:postId', async (c) => {
  const postId = c.req.param('postId');
  const modName = context.username ?? 'unknown_mod';
  const body = await c.req.json<{
    text: string;
    category?: NoteCategory;
    priority?: NotePriority;
    pinned?: boolean;
  }>();

  if (!body.text) {
    return c.json({ success: false, error: 'Note text is required' }, 400);
  }

  const noteInput: {
    text: string;
    author: string;
    category?: NoteCategory;
    priority?: NotePriority;
    pinned?: boolean;
  } = {
    text: body.text,
    author: modName,
  };
  if (body.category !== undefined) noteInput.category = body.category;
  if (body.priority !== undefined) noteInput.priority = body.priority;
  if (body.pinned !== undefined) noteInput.pinned = body.pinned;

  const note = await addNote(postId, noteInput);

  // Track high-priority flags for workload dashboard
  if (note.priority === 'high' && note.category === 'action_required') {
    await markPostFlagged(postId);
  }

  await logActivity({
    modName,
    action: 'added_note',
    target: postId,
    targetTitle: `Post ${postId}`,
  });

  return c.json({ success: true, data: note });
});

api.patch('/notes/:postId/:noteId', async (c) => {
  const postId = c.req.param('postId');
  const noteId = c.req.param('noteId');
  const body = await c.req.json<{
    category?: NoteCategory;
    priority?: NotePriority;
    pinned?: boolean;
    text?: string;
  }>();

  const updated = await updateNote(postId, noteId, body);
  if (!updated) {
    return c.json({ success: false, error: 'Note not found' }, 404);
  }

  return c.json({ success: true, data: updated });
});

api.delete('/notes/:postId/:noteId', async (c) => {
  const postId = c.req.param('postId');
  const noteId = c.req.param('noteId');

  const deleted = await deleteNote(postId, noteId);
  if (!deleted) {
    return c.json({ success: false, error: 'Note not found' }, 404);
  }

  return c.json({ success: true });
});

// ──────────────────────────────────────────────
// Workload Dashboard
// ──────────────────────────────────────────────

api.get('/workload', async (c) => {
  const snapshot = await getWorkloadSnapshot();
  return c.json({ success: true, data: snapshot });
});

// ──────────────────────────────────────────────
// Presence
// ──────────────────────────────────────────────

api.get('/presence/:postId', async (c) => {
  const postId = c.req.param('postId');
  const presence = await getPresence(postId);
  return c.json({ success: true, data: presence });
});

api.post('/claim/:postId', async (c) => {
  const postId = c.req.param('postId');
  const modName = context.username ?? 'unknown_mod';

  const existing = await getPresence(postId);
  if (existing) {
    return c.json({
      success: false,
      error: `Already claimed by u/${existing.modName}`,
    }, 409);
  }

  const presence = await claimPost(postId, modName);
  await logActivity({
    modName,
    action: 'claimed',
    target: postId,
    targetTitle: `Post ${postId}`,
  });

  return c.json({ success: true, data: presence });
});

api.post('/release/:postId', async (c) => {
  const postId = c.req.param('postId');
  const modName = context.username ?? 'unknown_mod';

  await releasePost(postId, modName);
  await logActivity({
    modName,
    action: 'released',
    target: postId,
    targetTitle: `Post ${postId}`,
  });

  return c.json({ success: true });
});

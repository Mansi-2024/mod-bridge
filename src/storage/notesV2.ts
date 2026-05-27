import { redis } from '@devvit/web/server';
import type { NoteV1, NoteV2, NoteV2Update, NoteCategory, NotePriority } from '../types.js';

const NOTE_V2_PREFIX = 'note_v2:';
const NOTE_V1_PREFIX = 'note:';
const MAX_NOTES_PER_POST = 100;

/**
 * Generate a unique note ID.
 */
function generateNoteId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Priority sort weight — higher priority sorts first.
 */
const PRIORITY_WEIGHT: Record<NotePriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Sort notes: pinned first, then by priority (high→low), then by timestamp (newest first).
 */
function sortNotes(notes: NoteV2[]): NoteV2[] {
  return [...notes].sort((a, b) => {
    // Pinned first
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    // Then priority (high → low)
    const pa = PRIORITY_WEIGHT[a.priority] ?? 0;
    const pb = PRIORITY_WEIGHT[b.priority] ?? 0;
    if (pa !== pb) return pb - pa;
    // Then newest first
    return b.timestamp - a.timestamp;
  });
}

/**
 * Read raw notes array from Redis for a given post.
 */
async function readNotes(postId: string): Promise<NoteV2[]> {
  try {
    const raw = await redis.get(`${NOTE_V2_PREFIX}${postId}`);
    if (!raw) return [];
    return JSON.parse(raw) as NoteV2[];
  } catch {
    return [];
  }
}

/**
 * Write notes array to Redis for a given post.
 */
async function writeNotes(postId: string, notes: NoteV2[]): Promise<void> {
  await redis.set(`${NOTE_V2_PREFIX}${postId}`, JSON.stringify(notes));
}

/**
 * Add a new note to a post.
 */
export async function addNote(
  postId: string,
  note: {
    text: string;
    author: string;
    category?: NoteCategory;
    priority?: NotePriority;
    pinned?: boolean;
  }
): Promise<NoteV2> {
  const newNote: NoteV2 = {
    id: generateNoteId(),
    text: note.text,
    author: note.author,
    timestamp: Date.now(),
    category: note.category ?? 'info',
    priority: note.priority ?? 'medium',
    pinned: note.pinned ?? false,
  };

  const notes = await readNotes(postId);
  notes.unshift(newNote);

  // Trim to max (remove oldest unpinned first)
  if (notes.length > MAX_NOTES_PER_POST) {
    const pinned = notes.filter((n) => n.pinned);
    const unpinned = notes.filter((n) => !n.pinned);
    const trimmedUnpinned = unpinned.slice(0, MAX_NOTES_PER_POST - pinned.length);
    await writeNotes(postId, [...pinned, ...trimmedUnpinned]);
  } else {
    await writeNotes(postId, notes);
  }

  return newNote;
}

/**
 * Get all notes for a post, sorted by pinned → priority → timestamp.
 */
export async function getNotes(postId: string): Promise<NoteV2[]> {
  // Try V2 first
  let notes = await readNotes(postId);

  // If empty, try migrating from V1
  if (notes.length === 0) {
    notes = await migrateFromV1(postId);
  }

  return sortNotes(notes);
}

/**
 * Get notes filtered by category.
 */
export async function getNotesByCategory(
  postId: string,
  category: NoteCategory
): Promise<NoteV2[]> {
  const notes = await getNotes(postId);
  return notes.filter((n) => n.category === category);
}

/**
 * Update an existing note's category, priority, or pinned status.
 */
export async function updateNote(
  postId: string,
  noteId: string,
  updates: NoteV2Update
): Promise<NoteV2 | null> {
  const notes = await readNotes(postId);
  const index = notes.findIndex((n) => n.id === noteId);
  if (index === -1) return null;

  const note = notes[index]!;
  if (updates.category !== undefined) note.category = updates.category;
  if (updates.priority !== undefined) note.priority = updates.priority;
  if (updates.pinned !== undefined) note.pinned = updates.pinned;
  if (updates.text !== undefined) note.text = updates.text;

  notes[index] = note;
  await writeNotes(postId, notes);

  return note;
}

/**
 * Delete a single note by ID.
 */
export async function deleteNote(postId: string, noteId: string): Promise<boolean> {
  const notes = await readNotes(postId);
  const filtered = notes.filter((n) => n.id !== noteId);
  if (filtered.length === notes.length) return false;

  await writeNotes(postId, filtered);
  return true;
}

/**
 * Clear all notes for a post.
 */
export async function clearNotes(postId: string): Promise<void> {
  try {
    await redis.del(`${NOTE_V2_PREFIX}${postId}`);
  } catch (error) {
    console.error(`Failed to clear notes for ${postId}:`, error);
  }
}

/**
 * Migrate V1 notes to V2 format.
 * Reads from `note:{postId}`, converts to V2, stores in `note_v2:{postId}`.
 * Returns the migrated notes (empty array if no V1 data).
 */
export async function migrateFromV1(postId: string): Promise<NoteV2[]> {
  try {
    const raw = await redis.get(`${NOTE_V1_PREFIX}${postId}`);
    if (!raw) return [];

    const v1Notes = JSON.parse(raw) as NoteV1[];
    if (!Array.isArray(v1Notes) || v1Notes.length === 0) return [];

    const v2Notes: NoteV2[] = v1Notes.map((v1) => ({
      id: generateNoteId(),
      text: v1.text,
      author: v1.author,
      timestamp: v1.timestamp,
      category: 'info' as const,
      priority: 'medium' as const,
      pinned: false,
    }));

    await writeNotes(postId, v2Notes);
    return v2Notes;
  } catch (error) {
    console.error(`Failed to migrate V1 notes for ${postId}:`, error);
    return [];
  }
}

/**
 * Check if a post has any high-priority, action-required notes.
 * Used by the workload dashboard to find "flagged" posts.
 */
export async function hasHighPriorityFlag(postId: string): Promise<boolean> {
  const notes = await readNotes(postId);
  return notes.some(
    (n) => n.priority === 'high' && n.category === 'action_required'
  );
}

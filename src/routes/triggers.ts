import { Hono } from 'hono';
import { indexModmail } from '../storage/modmail.js';

export const triggers = new Hono();

// ──────────────────────────────────────────────
// App Install — initialization hook
// ──────────────────────────────────────────────
triggers.post('/on-app-install', async (c) => {
  console.log('[mod-bridge] App installed. Ready to go.');
  return c.json({ success: true });
});

// ──────────────────────────────────────────────
// Modmail Trigger — auto-index incoming modmail
// ──────────────────────────────────────────────
interface ModmailTriggerPayload {
  conversationId?: string;
}

triggers.post('/on-modmail', async (c) => {
  try {
    const payload = await c.req.json<ModmailTriggerPayload>();
    const conversationId = payload.conversationId;

    if (conversationId) {
      await indexModmail(conversationId);
      console.log(`[mod-bridge] Indexed modmail conversation: ${conversationId}`);
    }
  } catch (error) {
    console.error('[mod-bridge] Failed to process modmail trigger:', error);
  }

  return c.json({ success: true });
});

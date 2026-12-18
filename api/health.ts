import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGeminiApiKey } from '../server/classifyLitterService.ts';
import { sendJson } from '../server/nodeHttpHelpers.ts';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    aiConfigured: Boolean(getGeminiApiKey()),
  });
}

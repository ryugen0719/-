import type { IncomingMessage, ServerResponse } from 'node:http';
import { classifyLitterRequestBody } from '../../server/classifyLitterService.ts';
import {
  InvalidJsonBodyError,
  PayloadTooLargeError,
  readJsonBody,
  sendJson,
} from '../../server/nodeHttpHelpers.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req, 6 * 1024 * 1024);
    const result = await classifyLitterRequestBody(body);
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return;
    }
    sendJson(res, 200, { classification: result.classification });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: '画像サイズが大きすぎます。少し解像度を落としてお試しください。' });
      return;
    }
    if (err instanceof InvalidJsonBodyError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    console.error('[api/ai/classify-litter] unexpected error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 502, {
      error: 'AI判定サーバーとの通信に失敗しました。手動で項目を選択して記録を続けてください。',
    });
  }
}

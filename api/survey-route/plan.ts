import type { IncomingMessage, ServerResponse } from 'node:http';
import { planSurveyRouteBody } from '../../server/surveyRouteService.ts';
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
    const body = await readJsonBody(req, 1024 * 1024);
    const result = await planSurveyRouteBody(body);
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return;
    }
    sendJson(res, 200, { plan: result.plan });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: err.message });
      return;
    }
    if (err instanceof InvalidJsonBodyError) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    console.error('[api/survey-route/plan] unexpected error:', err instanceof Error ? err.message : 'unknown');
    sendJson(res, 502, { error: 'ルート生成中に通信エラーが発生しました。' });
  }
}

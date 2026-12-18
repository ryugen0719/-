import 'dotenv/config';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  LITTER_DECISION_QUESTIONS,
  parseLitterDecisionAnswers,
  validateClassifyImagePayload,
  type RawDecisionAnswersMap,
} from './src/utils/aiLitterDecision.ts';
import {
  buildCoveragePlanFromOverpass,
  buildFallbackGridSegments,
  buildOverpassRoadQuery,
  getBoundaryCenterAndBounds,
  validateSurveyBoundaryInput,
  type OverpassResponseLike,
} from './src/utils/surveyCoveragePlanner.ts';
import { TeamSurveyHub } from './server/teamSurveyHub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.API_KEY?.trim() || '';
  return key.length > 0 ? key : null;
}

function createDecisionsClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: unknown; code?: unknown; cause?: { status?: unknown } };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.code === 'number') return candidate.code;
  if (typeof candidate.cause?.status === 'number') return candidate.cause.status;
  return null;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '7mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(getGeminiApiKey()),
    });
  });

  app.post('/api/ai/classify-litter', async (req: Request, res: Response) => {
    const validated = validateClassifyImagePayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI判定のAPIキーが設定されていません。手動で項目を選択して記録を続けてください。',
      });
      return;
    }

    try {
      const ai = createDecisionsClient(apiKey);
      const response = await ai.decisions.create({
        model: 'gemini-decision-2',
        input: [
          {
            type: 'text',
            text: 'Evaluate this outdoor field-survey photograph for MachiTrace litter logging. Identify whether litter is present, whether any identifiable human face or readable vehicle license plate is visible, the single most prominent litter category, micro-spot location, surrounding land-use environment, accumulation condition, physical cleanup bag-size effort (independent of camera zoom), camera distance framing (closeup/medium/wide), and nearby water/drain, trash-bin, shrub, and fence context.',
          },
          {
            type: 'image',
            data: validated.data.base64Data,
            mime_type: validated.data.mimeType,
            resolution: 'medium',
          },
        ],
        questions: LITTER_DECISION_QUESTIONS,
      });

      const rawAnswers = response.answers as RawDecisionAnswersMap | undefined;
      if (!rawAnswers || Object.keys(rawAnswers).length === 0) {
        res.status(400).json({
          error: '写真を解析できませんでした。別の角度から撮り直すか、手動で入力してください。',
        });
        return;
      }

      const classification = parseLitterDecisionAnswers(rawAnswers);
      res.json({ classification });
    } catch (err: unknown) {
      const status = extractHttpStatus(err);
      if (status === 429) {
        res.status(429).json({
          error: 'AI判定の利用上限に達しました。少し待ってから再試行するか、手動で入力してください。',
        });
        return;
      }
      if (status === 401 || status === 403) {
        res.status(403).json({
          error: 'AI判定サービスの認証に失敗しました。手動で項目を選択して記録してください。',
        });
        return;
      }
      if (status === 400) {
        res.status(400).json({
          error: '画像の解析リクエストが受理されませんでした。別の写真でお試しください。',
        });
        return;
      }
      console.error('[api/ai/classify-litter] upstream error:', err instanceof Error ? err.message : 'unknown');
      res.status(502).json({
        error: 'AI判定サーバーとの通信に失敗しました。手動で項目を選択して記録を続けてください。',
      });
    }
  });

  app.post('/api/survey-route/plan', async (req: Request, res: Response) => {
    const validated = validateSurveyBoundaryInput(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const query = buildOverpassRoadQuery(validated.boundary);
    const bounds = getBoundaryCenterAndBounds(validated.boundary);
    const osmMapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bounds.minLng.toFixed(6)},${bounds.minLat.toFixed(6)},${bounds.maxLng.toFixed(6)},${bounds.maxLat.toFixed(6)}`;

    const providers: Array<() => Promise<OverpassResponseLike>> = [
      // 1. Official OpenStreetMap core map JSON API (fast, no Overpass queue congestion)
      async () => {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 9000);
        try {
          const upstream = await fetch(osmMapUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'MachiTrace/1.0 (Civic Litter Survey Route Planner)',
            },
            signal: ctrl.signal,
          });
          if (!upstream.ok) throw new Error(`OSM HTTP ${upstream.status}`);
          const parsed = (await upstream.json()) as OverpassResponseLike;
          if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
            throw new Error('Empty OSM elements');
          }
          return parsed;
        } finally {
          clearTimeout(tid);
        }
      },
      // 2. Overpass API mirror
      async () => {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8000);
        try {
          const upstream = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'User-Agent': 'MachiTrace/1.0',
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: ctrl.signal,
          });
          if (!upstream.ok) throw new Error(`Overpass HTTP ${upstream.status}`);
          const parsed = (await upstream.json()) as OverpassResponseLike;
          if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
            throw new Error('Empty Overpass elements');
          }
          return parsed;
        } finally {
          clearTimeout(tid);
        }
      },
    ];

    let overpassJson: OverpassResponseLike | null = null;
    try {
      overpassJson = await Promise.any(providers.map((fn) => fn()));
    } catch {
      overpassJson = null;
    }

    const rawBody = req.body as { areaGroupId?: unknown; roundNumber?: unknown } | undefined;
    const areaGroupId =
      typeof rawBody?.areaGroupId === 'string' && rawBody.areaGroupId.trim().length > 0
        ? rawBody.areaGroupId.trim().slice(0, 64)
        : undefined;
    const roundNumber =
      typeof rawBody?.roundNumber === 'number' && Number.isFinite(rawBody.roundNumber) && rawBody.roundNumber >= 1
        ? Math.round(rawBody.roundNumber)
        : 1;

    if (overpassJson) {
      const plan = buildCoveragePlanFromOverpass({
        overpass: overpassJson,
        boundary: validated.boundary,
        name: validated.name,
        startPoint: validated.startPoint,
        areaGroupId,
        roundNumber,
      });
      res.json({ plan });
      return;
    }

    const fallbackSegments = buildFallbackGridSegments(validated.boundary);
    const totalLengthMeters = fallbackSegments.reduce((s, seg) => s + seg.lengthMeters, 0);
    res.json({
      plan: {
        id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        areaGroupId:
          areaGroupId ?? `area-grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        roundNumber,
        name:
          validated.name ||
          (validated.boundary.mode === 'radius'
            ? `半径${Math.round(validated.boundary.radiusMeters)}m 巡回調査`
            : '指定範囲の道なり調査'),
        boundary: validated.boundary,
        source: 'grid_fallback',
        sourceNote:
          '道路地図サーバーが混雑しているため、範囲内を抜け漏れなく回るエリア網羅ルートを生成しました。',
        segments: fallbackSegments,
        totalLengthMeters,
        estimatedWalkMinutes: Math.max(3, Math.round(totalLengthMeters / 50)),
        createdAt: new Date().toISOString(),
      },
    });
  });

  const teamSurveyHub = new TeamSurveyHub(path.resolve(__dirname, '.data'));
  teamSurveyHub.mountExpressRoutes(app);

  // Return JSON 404 for unknown API routes so they never fall back to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'APIエンドポイントが見つかりません。' });
  });

  // Handle oversized or malformed JSON request payloads cleanly
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err || typeof err !== 'object') {
      next(err);
      return;
    }
    const bodyErr = err as { type?: string; status?: number };
    if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413) {
      res.status(413).json({
        error: '画像サイズが大きすぎます（最大4MBまで対応しています）。',
      });
      return;
    }
    if (err instanceof SyntaxError && bodyErr.status === 400) {
      res.status(400).json({ error: 'リクエストデータの形式が正しくありません。' });
      return;
    }
    next(err);
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  teamSurveyHub.attachWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MachiTrace server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

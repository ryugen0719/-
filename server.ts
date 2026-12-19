import 'dotenv/config';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyLitterRequestBody,
  getGeminiApiKey,
} from './server/classifyLitterService.ts';
import { planSurveyRouteBody } from './server/surveyRouteService.ts';
import { TeamSurveyHub } from './server/teamSurveyHub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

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
    const result = await classifyLitterRequestBody(req.body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ classification: result.classification });
  });

  app.post('/api/survey-route/plan', async (req: Request, res: Response) => {
    const result = await planSurveyRouteBody(req.body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ plan: result.plan });
  });

  app.get('/api/map-tiles/:z/:x/:y.png', async (req: Request, res: Response) => {
    const z = Number.parseInt(String(req.params.z ?? ''), 10);
    const x = Number.parseInt(String(req.params.x ?? ''), 10);
    const y = Number.parseInt(String(req.params.y ?? ''), 10);

    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 19
    ) {
      res.status(400).json({ error: 'Invalid tile coordinates.' });
      return;
    }

    const maxIndex = 2 ** z;
    if (x < 0 || x >= maxIndex || y < 0 || y >= maxIndex) {
      res.status(400).json({ error: 'Tile coordinates out of bounds.' });
      return;
    }

    const upstreamUrl = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const upstream = await fetch(upstreamUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'GomiLogMapExport/1.0 (+https://gomilog.local)',
          Accept: 'image/png,image/*;q=0.8',
        },
      });
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'image/png';
      if (!contentType.startsWith('image/')) {
        res.status(502).end();
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.status(200).send(buf);
    } catch {
      res.status(502).end();
    } finally {
      clearTimeout(timeout);
    }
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

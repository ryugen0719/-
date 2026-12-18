import { GoogleGenAI } from '@google/genai';
import {
  LITTER_DECISION_QUESTIONS,
  LITTER_INTERACTION_JSON_SCHEMA,
  parseLitterDecisionAnswers,
  parseLitterInteractionJson,
  validateClassifyImagePayload,
  type LitterAiClassification,
  type RawDecisionAnswersMap,
} from '../src/utils/aiLitterDecision.ts';

export function getGeminiApiKey(): string | null {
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

function createInteractionsClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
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

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type ClassifyLitterServiceResult =
  | { ok: true; classification: LitterAiClassification }
  | { ok: false; status: number; error: string };

export async function classifyLitterRequestBody(
  body: unknown,
): Promise<ClassifyLitterServiceResult> {
  const validated = validateClassifyImagePayload(body);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'AI判定のAPIキー（GEMINI_API_KEY）がサーバーに設定されていません。手動で項目を選択して記録を続けてください。',
    };
  }

  try {
    const decisionsAi = createDecisionsClient(apiKey);
    const runDecision = () =>
      withTimeout(
        decisionsAi.decisions.create({
          model: 'gemini-decision-2',
          input: [
            {
              type: 'text',
              text: 'Evaluate this outdoor field-survey photograph for litter logging. Identify whether litter is present, whether any identifiable human face or readable vehicle license plate is visible, the single most prominent litter category, micro-spot location, surrounding land-use environment, accumulation condition, physical cleanup bag-size effort (independent of camera zoom), camera distance framing (closeup/medium/wide), and nearby water/drain, trash-bin, shrub, and fence context.',
            },
            {
              type: 'image',
              data: validated.data.base64Data,
              mime_type: validated.data.mimeType,
              resolution: 'medium',
            },
          ],
          questions: LITTER_DECISION_QUESTIONS,
        }),
        18000,
        'gemini-decision-2',
      );

    let decisionErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await runDecision();
        const rawAnswers = response.answers as RawDecisionAnswersMap | undefined;
        if (rawAnswers && Object.keys(rawAnswers).length > 0) {
          const classification = parseLitterDecisionAnswers(rawAnswers);
          return { ok: true, classification };
        }
        decisionErr = new Error('Empty decision answers');
        break;
      } catch (err: unknown) {
        decisionErr = err;
        const status = extractHttpStatus(err);
        if (status === 400 || status === 401 || status === 403 || status === 429) {
          throw err;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    console.warn(
      '[classify-litter] falling back to gemini-4-hydrogen:',
      decisionErr instanceof Error ? decisionErr.message : 'unknown',
    );
    const interactionsAi = createInteractionsClient(apiKey);
    const interaction = await withTimeout(
      interactionsAi.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        generation_config: { thinking_level: 'low' },
        input: [
          {
            type: 'image',
            mime_type: validated.data.mimeType,
            data: validated.data.base64Data,
          },
          {
            type: 'text',
            text:
              'Evaluate this outdoor field-survey litter photograph and return ONLY strict JSON matching the schema. ' +
              'Estimate containsLitterProbability (0..1), privacyRiskProbability (0..1 for visible human face or readable license plate), ' +
              'most prominent category, spotType, surrounding environment, accumulation condition, cleanup bag quantityLevel (low=hand-pick, medium=shopping bag, high=45L bag, massive=multiple bags), shotScale, and boolean nearDrain/hasTrashBin/hasShrubs/hasFence.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LITTER_INTERACTION_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      }),
      38000,
      'gemini-4-hydrogen',
    );

    const fallbackParsed = parseLitterInteractionJson(interaction.output_text ?? '');
    if (!fallbackParsed) {
      return {
        ok: false,
        status: 400,
        error: '写真を解析できませんでした。別の角度から撮り直すか、手動で入力してください。',
      };
    }

    return { ok: true, classification: fallbackParsed };
  } catch (err: unknown) {
    const status = extractHttpStatus(err);
    if (status === 429) {
      return {
        ok: false,
        status: 429,
        error: 'AI判定の利用上限に達しました。少し待ってから再試行するか、手動で入力してください。',
      };
    }
    if (status === 401 || status === 403) {
      return {
        ok: false,
        status: 403,
        error: 'AI判定サービスの認証に失敗しました。手動で項目を選択して記録してください。',
      };
    }
    if (status === 400) {
      return {
        ok: false,
        status: 400,
        error: '画像の解析リクエストが受理されませんでした。別の写真でお試しください。',
      };
    }
    console.error(
      '[classify-litter] upstream error:',
      err instanceof Error ? err.message : 'unknown',
    );
    return {
      ok: false,
      status: 502,
      error: 'AI判定サーバーとの通信に失敗しました。手動で項目を選択して記録を続けてください。',
    };
  }
}

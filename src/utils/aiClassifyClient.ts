import type { LitterAiClassification } from './aiLitterDecision';
import { blobToBase64 } from './imageCompressor';

interface ClassifyLitterApiResponse {
  classification?: LitterAiClassification;
  error?: string;
}

const CLASSIFY_TIMEOUT_MS = 45000;

export async function classifyLitterPhotoBlob(
  blob: Blob,
  signal?: AbortSignal,
): Promise<LitterAiClassification> {
  const imageBase64 = await blobToBase64(blob);
  const mimeType =
    blob.type === 'image/png' || blob.type === 'image/webp' || blob.type === 'image/jpeg'
      ? blob.type
      : 'image/jpeg';

  const timeoutCtrl = new AbortController();
  let timedOut = false;
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    timeoutCtrl.abort();
  }, CLASSIFY_TIMEOUT_MS);

  const forwardAbort = () => timeoutCtrl.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch('/api/ai/classify-litter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageBase64,
        mimeType,
      }),
      signal: timeoutCtrl.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut && !signal?.aborted) {
        throw new Error('AI判定がタイムアウトしました。再判定するか、手動で選択してください。');
      }
      throw err;
    }
    throw new Error('通信エラーが発生しました。ネットワークを確認するか、手動で入力してください。');
  } finally {
    globalThis.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', forwardAbort);
  }

  let payload: ClassifyLitterApiResponse = {};
  try {
    payload = (await response.json()) as ClassifyLitterApiResponse;
  } catch {
    // Non-JSON response handled below
  }

  if (!response.ok || !payload.classification) {
    throw new Error(
      payload.error ||
        'AI自動分類を実行できませんでした。手動で項目を選択して登録を続けてください。',
    );
  }

  return payload.classification;
}

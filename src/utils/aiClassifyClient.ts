import type { LitterAiClassification } from './aiLitterDecision';
import { blobToBase64 } from './imageCompressor';

interface ClassifyLitterApiResponse {
  classification?: LitterAiClassification;
  error?: string;
}

export async function classifyLitterPhotoBlob(
  blob: Blob,
  signal?: AbortSignal,
): Promise<LitterAiClassification> {
  const imageBase64 = await blobToBase64(blob);
  const mimeType =
    blob.type === 'image/png' || blob.type === 'image/webp' || blob.type === 'image/jpeg'
      ? blob.type
      : 'image/jpeg';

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
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('通信エラーが発生しました。ネットワークを確認するか、手動で入力してください。');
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

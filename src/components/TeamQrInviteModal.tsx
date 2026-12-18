import { useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2, QrCode, Users, X } from 'lucide-react';
import type { TeamSurveyRoom } from '../utils/teamSurvey';

interface TeamQrInviteModalProps {
  room: TeamSurveyRoom | null;
  onClose: () => void;
}

interface QrMatrixData {
  size: number;
  cells: Array<{ x: number; y: number }>;
}

function buildQrMatrix(text: string): QrMatrixData | null {
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const cells: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (qr.modules.get(x, y)) {
          cells.push({ x, y });
        }
      }
    }
    return { size, cells };
  } catch {
    return null;
  }
}

export function TeamQrInviteModal({ room, onClose }: TeamQrInviteModalProps) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const inviteUrl = useMemo(() => {
    if (!room) return '';
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://gomilog.app';
    return `${origin}/?room=${room.code}`;
  }, [room]);

  const qrMatrix = useMemo(() => {
    if (!inviteUrl) return null;
    return buildQrMatrix(inviteUrl);
  }, [inviteUrl]);

  if (!room) return null;

  const onlineCount = room.members.filter((m) => m.online).length;

  const handleCopy = async (kind: 'code' | 'link') => {
    const text = kind === 'code' ? room.code : inviteUrl;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const input = document.createElement('input');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 2000);
  };

  const quietZone = 3;
  const viewBoxSize = qrMatrix ? qrMatrix.size + quietZone * 2 : 33;

  return (
    <div
      data-testid="team-qr-invite-modal"
      role="dialog"
      aria-modal="true"
      aria-label="班の招待QRコード"
      className="fixed inset-0 z-[1150] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white rounded-3xl border border-slate-200 shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-teal-700 shrink-0" />
              班の調査ルームに招待
            </h2>
            <p className="text-xs text-slate-500 mt-1 truncate">
              {room.name} · 参加中 {onlineCount}/{room.members.length}名
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="招待QRを閉じる"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-800 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* High-Contrast Scannable SVG QR Code */}
        <div className="flex flex-col items-center gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-5">
          {qrMatrix ? (
            <div className="bg-white p-3 rounded-2xl border border-slate-200">
              <svg
                data-testid="team-invite-qr-svg"
                viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
                className="w-48 h-48 block"
                role="img"
                aria-label={`招待コード ${room.code} のQRコード`}
                shapeRendering="crispEdges"
              >
                <rect width={viewBoxSize} height={viewBoxSize} fill="#FFFFFF" />
                {qrMatrix.cells.map((cell) => (
                  <rect
                    key={`${cell.x}-${cell.y}`}
                    x={cell.x + quietZone}
                    y={cell.y + quietZone}
                    width={1}
                    height={1}
                    fill="#0F172A"
                  />
                ))}
              </svg>
            </div>
          ) : (
            <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-500 bg-white rounded-2xl border border-slate-200">
              QRコードを生成できませんでした
            </div>
          )}

          <p className="text-xs text-slate-600 text-center leading-relaxed">
            班員のスマホカメラで読み取ると、同じ調査エリアと分担ルートへそのまま合流できます。
          </p>
        </div>

        {/* Room Code & Copy Controls */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">招待コード（6文字）</div>
              <div
                data-testid="qr-modal-room-code"
                className="text-lg font-bold font-mono tracking-[0.22em] text-slate-900 tabular-nums"
              >
                {room.code}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy('code')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl whitespace-nowrap shrink-0"
            >
              {copied === 'code' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  コピー済
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  コピー
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopy('link')}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[46px] px-4 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
          >
            {copied === 'link' ? (
              <>
                <Check className="w-4 h-4" />
                招待リンクをコピーしました
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4" />
                招待リンクをコピーしてLINE・Classroom等で共有
              </>
            )}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 pt-1">
            <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>最大20名まで同時参加・リアルタイム同期に対応</span>
          </div>
        </div>
      </div>
    </div>
  );
}

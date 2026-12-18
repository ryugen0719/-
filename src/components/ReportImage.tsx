import { useEffect, useState } from 'react';
import { CameraOff } from 'lucide-react';
import { isLocalPhotoRef, loadLocalPhotoUrl } from '../utils/localPhotoStore';

interface ReportImageProps {
  src?: string;
  alt: string;
  className?: string;
  compactFallback?: boolean;
}

export function ReportImage({
  src,
  alt,
  className = 'w-full h-40 object-cover',
  compactFallback = false,
}: ReportImageProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    src && !isLocalPhotoRef(src) ? src : null,
  );
  const [loadingLocal, setLoadingLocal] = useState<boolean>(() => isLocalPhotoRef(src));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedSrc(null);
      setLoadingLocal(false);
      return;
    }

    if (!isLocalPhotoRef(src)) {
      setResolvedSrc(src);
      setLoadingLocal(false);
      return;
    }

    let cancelled = false;
    setLoadingLocal(true);
    loadLocalPhotoUrl(src)
      .then((url) => {
        if (cancelled) return;
        setResolvedSrc(url);
        setLoadingLocal(false);
        if (!url) setFailed(true);
      })
      .catch(() => {
        if (cancelled) return;
        setResolvedSrc(null);
        setLoadingLocal(false);
        setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  if (loadingLocal) {
    return (
      <div
        aria-label="写真を読み込み中"
        className={`bg-slate-100 animate-pulse ${className}`}
      />
    );
  }

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`bg-gradient-to-br from-slate-50 to-slate-100 text-slate-400 flex flex-col items-center justify-center gap-1.5 ${
          compactFallback ? '' : 'border-b border-slate-200/70'
        } ${className}`}
      >
        <div
          className={`${
            compactFallback ? 'w-7 h-7' : 'w-9 h-9'
          } rounded-full bg-white border border-slate-200 flex items-center justify-center shadow-2xs`}
        >
          <CameraOff
            className={`${compactFallback ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-slate-400`}
            aria-hidden="true"
          />
        </div>
        {!compactFallback && (
          <span className="text-[11px] font-medium text-slate-500">
            現地写真なし（文字・位置記録）
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

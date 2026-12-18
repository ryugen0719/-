import { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallCard() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  return (
    <>
      <section
        data-testid="pwa-install-card"
        className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4"
      >
        <div className="flex items-start gap-3 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="ごみログアプリアイコン"
            className="w-11 h-11 rounded-xl shrink-0 border border-slate-200"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">
              ホーム画面に追加してアプリのように使う
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              野外調査時にアプリアイコンからワンタップで起動し、全画面でマップ塗り絵調査と写真撮影を行えます。
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end">
          {isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              アプリをインストール
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200/80 rounded-xl whitespace-nowrap shrink-0 transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              ホーム画面への追加方法
            </button>
          )}
        </div>
      </section>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ホーム画面への追加方法"
          onClick={() => setShowGuide(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-5 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="ごみログアプリアイコン"
                  className="w-9 h-9 rounded-lg border border-slate-200"
                />
                <h3 className="text-sm font-bold text-slate-900">ホーム画面に追加</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="閉じる"
                className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isIOS ? (
              <ol className="text-xs text-slate-700 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  Safari下部の<strong>「共有」ボタン</strong>（四角から上矢印）をタップします。
                </li>
                <li>
                  メニューを下へスクロールし、<strong>「ホーム画面に追加」</strong>を選びます。
                </li>
                <li>
                  右上の<strong>「追加」</strong>を押すとアプリアイコンが配置されます。
                </li>
              </ol>
            ) : (
              <ol className="text-xs text-slate-700 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  ブラウザ右上のメニュー（︙）またはアドレスバーのインストールアイコンを開きます。
                </li>
                <li>
                  <strong>「ホーム画面に追加」</strong>または<strong>「アプリをインストール」</strong>を選択します。
                </li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 transition-colors"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </>
  );
}

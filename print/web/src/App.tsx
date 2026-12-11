import { useEffect, useState } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import {
  DEFAULT_PRINT_SETTINGS,
  DEFAULT_PRICING_RULES,
  type PrinterInfo,
  type PrintSettings,
} from '@pratham/shared';
import {
  fetchPrinterStatus,
  type CreatePaymentOrderResponse,
  type UploadedOrderResponse,
} from './api';
import { Header } from './components/Header';
import { ScreenAStart } from './components/ScreenAStart';
import { ScreenBUpload } from './components/ScreenBUpload';
import { ScreenCSettings } from './components/ScreenCSettings';
import { ScreenDPayment } from './components/ScreenDPayment';
import { ScreenESuccess } from './components/ScreenESuccess';
import type { Lang } from './i18n';

type Screen = 'A' | 'B' | 'C' | 'D' | 'E';

function getTokenFromPath(): string {
  const match = window.location.pathname.match(/^\/p\/([^/]+)/);
  return match?.[1] || 'campus-printer';
}

const FALLBACK_PRINTER: PrinterInfo = {
  id: 'loading',
  token: 'campus-printer',
  name: 'Campus Printer',
  shopName: "Pratham's Home",
  shopOpen: true,
  status: 'ONLINE',
  maxFileSizeMb: 25,
  maxCopies: 50,
  supportedPaperSizes: ['A4', 'A3', 'LETTER'],
  pricing: DEFAULT_PRICING_RULES,
};

export function App() {
  const [token] = useState<string>(getTokenFromPath);
  const [printer, setPrinter] = useState<PrinterInfo>(FALLBACK_PRINTER);
  const [loadingPrinter, setLoadingPrinter] = useState(true);
  const [printerError, setPrinterError] = useState<string | null>(null);

  const [lang, setLang] = useState<Lang>('en');
  const [screen, setScreen] = useState<Screen>('A');
  const [document, setDocument] = useState<UploadedOrderResponse | null>(null);
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [paymentOrder, setPaymentOrder] =
    useState<CreatePaymentOrderResponse | null>(null);
  const [completedOrderId, setCompletedOrderId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingPrinter(true);
    fetchPrinterStatus(token)
      .then((info) => {
        if (active) {
          setPrinter(info);
          setPrinterError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setPrinterError(
            err instanceof Error ? err.message : 'Unable to reach printer'
          );
        }
      })
      .finally(() => {
        if (active) setLoadingPrinter(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleResetFlow = () => {
    setDocument(null);
    setSettings(DEFAULT_PRINT_SETTINGS);
    setPaymentOrder(null);
    setCompletedOrderId(null);
    setScreen('A');
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Header
        printer={printer}
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === 'en' ? 'hi' : 'en'))}
      />

      <main className="mx-auto max-w-md px-4 py-5">
        {loadingPrinter ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-500">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          </div>
        ) : printerError ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-5 text-center shadow-sm">
            <AlertCircle className="mx-auto h-8 w-8 text-rose-600" />
            <p className="mt-2 text-sm font-semibold text-slate-800">
              {printerError}
            </p>
          </div>
        ) : (
          <>
            {screen === 'A' && (
              <ScreenAStart
                printer={printer}
                lang={lang}
                onStart={() => setScreen('B')}
              />
            )}

            {screen === 'B' && (
              <ScreenBUpload
                printer={printer}
                lang={lang}
                document={document}
                onDocumentReady={setDocument}
                onContinue={() => setScreen('C')}
                onBack={() => setScreen('A')}
              />
            )}

            {screen === 'C' && document && (
              <ScreenCSettings
                printer={printer}
                lang={lang}
                document={document}
                settings={settings}
                onChangeSettings={setSettings}
                onProceedToPayment={(po) => {
                  setPaymentOrder(po);
                  setScreen('D');
                }}
                onBack={() => setScreen('B')}
              />
            )}

            {screen === 'D' && paymentOrder && (
              <ScreenDPayment
                lang={lang}
                paymentOrder={paymentOrder}
                onSuccess={(orderId) => {
                  setCompletedOrderId(orderId);
                  setScreen('E');
                }}
                onBackToSettings={() => setScreen('C')}
              />
            )}

            {screen === 'E' && completedOrderId && (
              <ScreenESuccess
                lang={lang}
                orderId={completedOrderId}
                onPrintAnother={handleResetFlow}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
export default App;

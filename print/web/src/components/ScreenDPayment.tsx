import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { formatPaiseToInr, formatUtcToIst } from '@pratham/shared';
import {
  simulateDevPayment,
  verifyPayment,
  type CreatePaymentOrderResponse,
} from '../api';
import { TRANSLATIONS, type Lang } from '../i18n';

interface ScreenDPaymentProps {
  lang: Lang;
  paymentOrder: CreatePaymentOrderResponse;
  onSuccess: (orderId: string) => void;
  onBackToSettings: () => void;
}

type PaymentPhase =
  | 'CHECKOUT'
  | 'PROCESSING'
  | 'CONFIRMING'
  | 'SUCCESS_SPLASH'
  | 'FAILED';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

export function ScreenDPayment({
  lang,
  paymentOrder,
  onSuccess,
  onBackToSettings,
}: ScreenDPaymentProps) {
  const t = TRANSLATIONS[lang];
  const [phase, setPhase] = useState<PaymentPhase>(
    paymentOrder.simulated ? 'CHECKOUT' : 'PROCESSING'
  );
  const [txnId, setTxnId] = useState<string>('');
  const [paidAt, setPaidAt] = useState<string>(new Date().toISOString());
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [countdown, setCountdown] = useState<number>(4);

  // Real Razorpay Checkout when real keys are configured
  useEffect(() => {
    if (paymentOrder.simulated) return;

    if (!window.Razorpay) {
      setErrorMsg('Razorpay SDK failed to load. Please retry.');
      setPhase('FAILED');
      return;
    }

    const rzp = new window.Razorpay({
      key: paymentOrder.keyId,
      amount: paymentOrder.amount,
      currency: paymentOrder.currency,
      name: "Pratham's Home",
      description: `Print Order #${paymentOrder.shortCode}`,
      order_id: paymentOrder.razorpayOrderId,
      config: {
        display: {
          sequence: ['block.upi', 'block.card', 'block.netbanking'],
          preferences: { show_default_blocks: true },
        },
      },
      handler: async (response: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        setPhase('CONFIRMING');
        try {
          await verifyPayment(response);
          setTxnId(response.razorpay_payment_id);
          setPaidAt(new Date().toISOString());
          setPhase('SUCCESS_SPLASH');
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Verification failed'
          );
          setPhase('FAILED');
        }
      },
      modal: {
        ondismiss: () => {
          setErrorMsg('Payment cancelled');
          setPhase('FAILED');
        },
      },
      theme: { color: '#2563eb' },
    });

    rzp.open();
  }, [paymentOrder]);

  // 4-second auto-redirect countdown on green success screen
  useEffect(() => {
    if (phase !== 'SUCCESS_SPLASH') return;
    if (countdown <= 0) {
      onSuccess(paymentOrder.orderId);
      return;
    }
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [phase, countdown, onSuccess, paymentOrder.orderId]);

  const handleSimulatedAction = async (
    outcome: 'success' | 'failed' | 'cancelled',
    method: 'upi' | 'card'
  ) => {
    if (outcome !== 'success') {
      setPhase('PROCESSING');
      try {
        const res = await simulateDevPayment({
          razorpayOrderId: paymentOrder.razorpayOrderId,
          outcome,
          method,
        });
        setErrorMsg(res.reason || 'Payment failed');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Payment failed');
      }
      setPhase('FAILED');
      return;
    }

    setPhase('PROCESSING');
    setTimeout(async () => {
      setPhase('CONFIRMING');
      try {
        const res = await simulateDevPayment({
          razorpayOrderId: paymentOrder.razorpayOrderId,
          outcome: 'success',
          method,
        });
        if (res.ok && res.razorpayPaymentId) {
          setTxnId(res.razorpayPaymentId);
          setPaidAt(new Date().toISOString());
          setPhase('SUCCESS_SPLASH');
        } else {
          setErrorMsg(res.reason || 'Payment failed');
          setPhase('FAILED');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Payment failed');
        setPhase('FAILED');
      }
    }, 550);
  };

  if (phase === 'PROCESSING' || phase === 'CONFIRMING') {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 px-6 text-center text-white backdrop-blur-sm">
        <Loader2 className="h-12 w-12 animate-spin text-blue-400" />
        <p className="mt-4 text-lg font-bold">
          {phase === 'PROCESSING' ? t.processingPayment : t.confirmingPayment}
        </p>
        <p className="mt-1 text-sm text-slate-300">
          {formatPaiseToInr(paymentOrder.amount)} · {paymentOrder.printerName}
        </p>
      </div>
    );
  }

  if (phase === 'SUCCESS_SPLASH') {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-emerald-600 px-6 py-12 text-center text-white">
        <div className="mt-6 flex flex-col items-center">
          <div className="flex h-24 w-24 items-center justify-center rounded-full bg-white/20 ring-8 ring-white/10">
            <CheckCircle2 className="h-14 w-14 text-white" />
          </div>
          <h2 className="mt-6 text-2xl font-extrabold">{t.paymentSuccessTitle}</h2>
          <p className="mt-2 text-4xl font-black tracking-tight">
            {formatPaiseToInr(paymentOrder.amount)}
          </p>
          <p className="mt-2 text-sm font-medium text-emerald-100">
            {paymentOrder.printerName} · #{paymentOrder.shortCode}
          </p>

          <div className="mt-6 w-full max-w-xs space-y-2 rounded-2xl bg-emerald-700/60 p-4 text-xs text-emerald-50">
            <div className="flex justify-between">
              <span className="text-emerald-200">Date & Time</span>
              <span className="font-semibold">{formatUtcToIst(paidAt)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-emerald-200">Ref</span>
              <span className="truncate font-mono font-semibold">{txnId}</span>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700/70 px-3.5 py-1.5 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" />
            <span>{t.securedByRazorpay}</span>
          </div>
          <p className="text-sm font-medium text-emerald-100">
            {t.redirectingIn} <span className="font-bold">{countdown}</span>{' '}
            {t.seconds}
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'FAILED') {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <XCircle className="h-8 w-8" />
        </div>
        <h2 className="mt-3 text-lg font-bold text-slate-900">
          {t.paymentFailedTitle}
        </h2>
        <p className="mt-1 text-sm text-slate-500">{errorMsg}</p>
        <button
          type="button"
          onClick={onBackToSettings}
          className="mt-5 min-h-12 w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white active:bg-blue-700"
        >
          {t.retryPayment}
        </button>
      </div>
    );
  }

  // Simulated Test Checkout (UPI First) when Razorpay keys are placeholders
  return (
    <div className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-blue-600">
            {t.testCheckoutTitle}
          </p>
          <h2 className="mt-0.5 text-lg font-extrabold text-slate-900">
            Order #{paymentOrder.shortCode}
          </h2>
        </div>
        <p className="text-xl font-black text-slate-900">
          {formatPaiseToInr(paymentOrder.amount)}
        </p>
      </div>

      <div className="mt-4 space-y-2.5">
        <button
          type="button"
          onClick={() => handleSimulatedAction('success', 'upi')}
          className="flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm active:bg-blue-700"
        >
          <Smartphone className="h-4 w-4" />
          <span>{t.payViaUpi}</span>
        </button>

        <button
          type="button"
          onClick={() => handleSimulatedAction('success', 'card')}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 active:bg-slate-100"
        >
          <CreditCard className="h-4 w-4 text-slate-600" />
          <span>{t.payViaCard}</span>
        </button>

        <div className="grid grid-cols-2 gap-2 pt-2">
          <button
            type="button"
            onClick={() => handleSimulatedAction('failed', 'upi')}
            className="min-h-10 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700"
          >
            {t.simulateFailure}
          </button>
          <button
            type="button"
            onClick={() => handleSimulatedAction('cancelled', 'upi')}
            className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600"
          >
            {t.cancelPayment}
          </button>
        </div>
      </div>
    </div>
  );
}

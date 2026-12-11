import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Lock,
  RefreshCw,
  UploadCloud,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import type { PrinterInfo } from '@pratham/shared';
import { TRANSLATIONS, type Lang } from '../i18n';
import {
  uploadDocumentWithProgress,
  type UploadedOrderResponse,
} from '../api';
import { isSupportedFile } from '../mockData';

interface ScreenBUploadProps {
  printer: PrinterInfo;
  lang: Lang;
  document: UploadedOrderResponse | null;
  onDocumentReady: (doc: UploadedOrderResponse) => void;
  onContinue: () => void;
  onBack: () => void;
}

export function ScreenBUpload({
  printer,
  lang,
  document,
  onDocumentReady,
  onContinue,
  onBack,
}: ScreenBUploadProps) {
  const t = TRANSLATIONS[lang];
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);

    if (!isSupportedFile(file)) {
      setError(t.unsupportedType);
      e.target.value = '';
      return;
    }

    const maxBytes = printer.maxFileSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(`${t.fileTooLarge} ${printer.maxFileSizeMb} MB.`);
      e.target.value = '';
      return;
    }

    setUploading(true);
    setProgress(5);

    try {
      const uploaded = await uploadDocumentWithProgress(
        printer.token,
        file,
        (pct) => setProgress(pct)
      );
      onDocumentReady(uploaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      e.target.value = '';
    } finally {
      setUploading(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 active:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.back}</span>
        </button>
        <h2 className="text-lg font-bold text-slate-900">{t.uploadTitle}</h2>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png"
        onChange={handleFileChange}
        className="hidden"
      />

      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {!document && !uploading && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-300 bg-white px-5 py-10 text-center shadow-sm transition active:scale-[0.99] active:border-blue-500 active:bg-blue-50/40"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
            <UploadCloud className="h-7 w-7" />
          </div>
          <p className="mt-3 text-base font-bold text-slate-900">
            {t.tapToPickFile}
          </p>
          <p className="mt-1 text-xs font-medium text-blue-600">
            {t.pickFromPhone}
          </p>
          <p className="mt-3 text-xs text-slate-500">{t.uploadSubtitle}</p>
          <p className="mt-1 text-[11px] text-slate-400">
            {t.maxSizeNote}: {printer.maxFileSizeMb} MB
          </p>
        </button>
      )}

      {uploading && (
        <div className="rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
            <span>{t.uploadingText}</span>
            <span className="text-blue-600">{progress}%</span>
          </div>
          <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <Lock className="h-3.5 w-3.5 text-emerald-600" />
            <span>{t.autoDeleteNote}</span>
          </div>
        </div>
      )}

      {document && !uploading && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">
                    {document.fileName}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatBytes(document.fileSizeBytes)} ·{' '}
                    <span className="font-semibold text-slate-800">
                      {document.pageCount}{' '}
                      {document.pageCount === 1
                        ? t.pageDetected
                        : t.pagesDetected}
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 active:bg-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t.changeFile}</span>
              </button>
            </div>

            {/* Converted PDF Scrollable Preview */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  {t.previewTitle}
                </p>
                <a
                  href={document.previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600"
                >
                  <span>PDF</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                <iframe
                  title="PDF Preview"
                  src={`${document.previewUrl}#toolbar=0&navpanes=0`}
                  className="h-56 w-full bg-white"
                />
              </div>

              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
                <FileText className="h-3.5 w-3.5 text-blue-500" />
                <span>
                  Order #{document.shortCode} · {document.pageCount}{' '}
                  {document.pageCount === 1 ? t.pageDetected : t.pagesDetected}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onContinue}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3.5 text-base font-semibold text-white shadow-md shadow-blue-600/20 active:bg-blue-700"
          >
            <span>{t.continueToSettings}</span>
            <ArrowRight className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}

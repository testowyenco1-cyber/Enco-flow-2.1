import React from 'react';
import { AlertOctagon, RefreshCw } from 'lucide-react';
import type { PublicHealthStatus } from '../services/systemService';

interface SystemHealthBannerProps {
  health: PublicHealthStatus | null;
  onRetry?: () => void;
}

export const SystemHealthBanner: React.FC<SystemHealthBannerProps> = ({ health, onRetry }) => {
  if (!health || health.status === 'ok') return null;

  return (
    <div
      role="alert"
      className="border-b border-rose-800 bg-rose-950 px-4 py-3 text-rose-100"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div className="text-xs leading-5">
            <p className="font-bold uppercase tracking-wide text-rose-200">
              Tryb awaryjny Fail-Safe ({health.failureCode || 'STORAGE_ERROR'})
            </p>
            <p className="text-rose-100/90">
              {health.failureMessage ||
                'Zapis i modyfikacje zostały zablokowane ze względu na niezgodność środowiska lub brak katalogu zewnętrznego.'}
            </p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-700 bg-rose-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sprawdź ponownie
          </button>
        )}
      </div>
    </div>
  );
};

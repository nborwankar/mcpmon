// src/renderer/components/DiagnosisPanel.tsx
// Shows LLM triage and deep analysis results as cards.
// Subscribes to window.mcpmon.onDiagnosis() for live updates.
// Each card shows tier, severity, category, summary, and optional
// root_cause/evidence/recommendation sections for deep analyses.

import { useState, useEffect } from 'react';
import { Brain, Zap, Search, Clock } from 'lucide-react';
import { cn } from '../lib/utils';
import FeedbackButtons from './FeedbackButtons';
import type { Diagnosis, EventSeverity } from '../../shared/types';

// Import types so the global Window augmentation is in scope
import '../types';

/** Severity badge styles — matches EventLine color scheme */
const SEVERITY_STYLES: Record<string, string> = {
  routine: 'bg-emerald-500/20 text-emerald-400',
  notable: 'bg-amber-500/20 text-amber-400',
  error:   'bg-red-500/20 text-red-400',
  crash:   'bg-purple-500/20 text-purple-400',
};

/** Tier badge styles */
const TIER_STYLES: Record<string, { bg: string; icon: typeof Zap }> = {
  triage: { bg: 'bg-blue-500/20 text-blue-400',   icon: Zap },
  deep:   { bg: 'bg-purple-500/20 text-purple-400', icon: Search },
};

/** Format duration_ms to human-readable (e.g., "1.2s") */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Format ISO timestamp to relative time */
function formatRelativeTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffSec = Math.floor(diffMs / 1000);

    if (diffSec < 0) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;

    return `${Math.floor(diffSec / 86400)}d ago`;
  } catch {
    return iso || '--';
  }
}

export default function DiagnosisPanel() {
  const [diagnoses, setDiagnoses] = useState<Diagnosis[]>([]);

  // Subscribe to live diagnosis updates
  useEffect(() => {
    if (!window.mcpmon) return;

    window.mcpmon.onDiagnosis((diagnosis: Diagnosis) => {
      setDiagnoses((prev) => {
        const next = [diagnosis, ...prev];
        // Cap to prevent unbounded growth
        if (next.length > 500) {
          return next.slice(0, 500);
        }
        return next;
      });
    });
  }, []);

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-800 shrink-0">
        <Brain className="h-4 w-4 text-gray-400" />
        <h2 className="text-sm font-semibold text-gray-200">Diagnoses</h2>
        <span className="text-xs text-gray-500 font-mono ml-2">
          {diagnoses.length} diagnos{diagnoses.length !== 1 ? 'es' : 'is'}
        </span>
      </div>

      {/* Diagnosis cards — scrollable area */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        {diagnoses.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-gray-600">
            <Brain className="h-8 w-8 mb-2 opacity-40" />
            <p className="text-sm">No diagnoses yet</p>
            <p className="text-xs mt-1">
              LLM triage and deep analysis results will appear here
            </p>
          </div>
        )}

        {diagnoses.map((diag) => {
          const tierInfo = TIER_STYLES[diag.tier] || TIER_STYLES.triage;
          const TierIcon = tierInfo.icon;
          const sevStyle = SEVERITY_STYLES[diag.severity] || SEVERITY_STYLES.routine;
          const isDeep = diag.tier === 'deep';

          return (
            <div
              key={diag.id ?? `${diag.event_id}-${diag.tier}-${diag.created_at}`}
              className={cn(
                'rounded-lg border px-3 py-2.5',
                isDeep
                  ? 'border-purple-500/20 bg-purple-500/5'
                  : 'border-gray-800 bg-gray-900/50',
              )}
            >
              {/* Top row: badges + feedback */}
              <div className="flex items-center gap-1.5 mb-1.5">
                {/* Tier badge */}
                <span
                  className={cn(
                    'flex items-center gap-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded',
                    tierInfo.bg,
                  )}
                >
                  <TierIcon className="h-2.5 w-2.5" />
                  {diag.tier === 'triage' ? 'Triage' : 'Deep Analysis'}
                </span>

                {/* Severity badge */}
                <span
                  className={cn(
                    'text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded',
                    sevStyle,
                  )}
                >
                  {diag.severity}
                </span>

                {/* Category badge */}
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-800 text-gray-500">
                  {diag.category}
                </span>

                {/* Spacer */}
                <div className="flex-1" />

                {/* Feedback buttons */}
                {diag.id != null && <FeedbackButtons diagnosisId={diag.id} />}
              </div>

              {/* Summary */}
              <p className="text-sm text-gray-200 leading-relaxed">{diag.summary}</p>

              {/* Deep analysis sections */}
              {isDeep && (
                <div className="mt-2 space-y-1.5">
                  {diag.root_cause && (
                    <div>
                      <span className="text-[10px] font-semibold uppercase text-gray-500">
                        Root Cause
                      </span>
                      <p className="text-xs text-gray-300 mt-0.5 leading-relaxed">
                        {diag.root_cause}
                      </p>
                    </div>
                  )}
                  {diag.evidence && (
                    <div>
                      <span className="text-[10px] font-semibold uppercase text-gray-500">
                        Evidence
                      </span>
                      <p className="text-xs text-gray-400 mt-0.5 leading-relaxed font-mono">
                        {diag.evidence}
                      </p>
                    </div>
                  )}
                  {diag.recommendation && (
                    <div>
                      <span className="text-[10px] font-semibold uppercase text-gray-500">
                        Recommendation
                      </span>
                      <p className="text-xs text-gray-300 mt-0.5 leading-relaxed">
                        {diag.recommendation}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Footer: model, duration, timestamp */}
              <div className="flex items-center gap-2 mt-2 text-[10px] text-gray-600">
                <span className="font-mono">
                  {diag.model} · {formatDuration(diag.duration_ms)}
                </span>
                {diag.created_at && (
                  <>
                    <span>·</span>
                    <span className="flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5" />
                      {formatRelativeTime(diag.created_at)}
                    </span>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

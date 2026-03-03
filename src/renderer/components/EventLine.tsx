// src/renderer/components/EventLine.tsx
// Individual event row — compact single-line format with severity badge,
// truncated message, optional JSON-RPC expansion, and source indicator.

import { useState, useCallback } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { FileText, Terminal, Braces, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';
import type { McpEvent, EventSeverity, LogSource } from '../../shared/types';

/** Color map for severity badges (bg + text) */
const SEVERITY_STYLES: Record<EventSeverity, string> = {
  routine:  'bg-emerald-500/20 text-emerald-400',
  notable:  'bg-amber-500/20 text-amber-400',
  error:    'bg-red-500/20 text-red-400',
  crash:    'bg-purple-500/20 text-purple-400',
};

/** Label text for severity badges */
const SEVERITY_LABELS: Record<EventSeverity, string> = {
  routine:  'routine',
  notable:  'notable',
  error:    'error',
  crash:    'crash',
};

/** Source icons — small indicator for mcp_file vs system_log */
const SOURCE_ICON: Record<LogSource, { icon: typeof FileText; label: string }> = {
  mcp_file:   { icon: FileText, label: 'MCP file log' },
  system_log: { icon: Terminal,  label: 'System log' },
};

/** Format ISO timestamp to HH:MM:SS */
function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso.slice(11, 19) || iso;
  }
}

/** Truncate message to maxLen characters */
function truncate(msg: string, maxLen: number = 80): string {
  if (msg.length <= maxLen) return msg;
  return msg.slice(0, maxLen) + '...';
}

/** Pretty-print JSON-RPC data (best effort) */
function formatJsonRpc(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

interface EventLineProps {
  event: McpEvent;
}

export default function EventLine({ event }: EventLineProps) {
  const [jsonExpanded, setJsonExpanded] = useState(false);

  const toggleJson = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setJsonExpanded((prev) => !prev);
  }, []);

  const SourceInfo = SOURCE_ICON[event.source] || SOURCE_ICON.mcp_file;
  const SourceIcon = SourceInfo.icon;
  const hasJson = Boolean(event.json_rpc_data);

  return (
    <div className="group">
      {/* Main row */}
      <div className="flex items-center gap-2 py-0.5 px-2 hover:bg-gray-800/50 rounded text-sm">
        {/* Timestamp */}
        <span className="text-gray-500 font-mono text-xs shrink-0 w-[62px]">
          {formatTime(event.timestamp)}
        </span>

        {/* Severity badge */}
        <span
          className={cn(
            'text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded shrink-0 w-[56px] text-center',
            SEVERITY_STYLES[event.severity],
          )}
        >
          {SEVERITY_LABELS[event.severity]}
        </span>

        {/* Event type */}
        <span className="text-gray-500 font-mono text-xs shrink-0 max-w-[120px] truncate">
          {event.event_type}
        </span>

        {/* Source icon */}
        <Tooltip.Provider delayDuration={300}>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <span className="shrink-0">
                <SourceIcon className="h-3 w-3 text-gray-600" />
              </span>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                className="bg-gray-800 text-gray-200 text-xs px-2 py-1 rounded shadow-lg border border-gray-700"
                sideOffset={4}
              >
                {SourceInfo.label}
                <Tooltip.Arrow className="fill-gray-800" />
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>

        {/* JSON-RPC badge (clickable) */}
        {hasJson && (
          <button
            onClick={toggleJson}
            className={cn(
              'flex items-center gap-0.5 text-[10px] font-mono px-1 py-0.5 rounded shrink-0',
              'bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 transition-colors',
            )}
            title="Toggle JSON-RPC payload"
          >
            <Braces className="h-2.5 w-2.5" />
            <span>JSON</span>
            {jsonExpanded ? (
              <ChevronDown className="h-2.5 w-2.5" />
            ) : (
              <ChevronRight className="h-2.5 w-2.5" />
            )}
          </button>
        )}

        {/* Message (truncated with full-text tooltip) */}
        <Tooltip.Provider delayDuration={400}>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <span className="text-gray-300 text-xs truncate min-w-0">
                {truncate(event.raw_message)}
              </span>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                className="bg-gray-800 text-gray-200 text-xs px-3 py-2 rounded shadow-lg border border-gray-700 max-w-md break-words"
                sideOffset={4}
                side="bottom"
                align="start"
              >
                <p className="font-mono whitespace-pre-wrap">{event.raw_message}</p>
                <Tooltip.Arrow className="fill-gray-800" />
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </Tooltip.Provider>
      </div>

      {/* JSON-RPC expanded payload */}
      {hasJson && jsonExpanded && (
        <div className="ml-[62px] pl-4 pr-2 pb-1">
          <pre className="text-[11px] font-mono text-blue-300/80 bg-gray-900 border border-gray-800 rounded p-2 overflow-x-auto max-h-48 whitespace-pre-wrap">
            {formatJsonRpc(event.json_rpc_data!)}
          </pre>
        </div>
      )}
    </div>
  );
}

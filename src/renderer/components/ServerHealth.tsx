// src/renderer/components/ServerHealth.tsx
// Server health dashboard — polls getServerStatus() every 5 seconds,
// displays each server as a card with status dot, uptime, error count,
// message count, and last event timestamp. Sorted: down first, then by error count desc.

import { useState, useEffect, useRef } from 'react';
import { Server, AlertTriangle, MessageSquare, Clock, Activity } from 'lucide-react';
import { cn } from '../lib/utils';
import type { ServerHealth as ServerHealthType, ServerStatus } from '../../shared/types';

// Import types so the global Window augmentation is in scope
import '../types';

/** Polling interval in milliseconds */
const POLL_INTERVAL_MS = 5_000;

/** Status dot colors */
const STATUS_DOT: Record<ServerStatus, string> = {
  up:      'bg-green-500',
  down:    'bg-red-500',
  unknown: 'bg-gray-500',
};

/** Status text labels */
const STATUS_TEXT: Record<ServerStatus, { label: string; color: string }> = {
  up:      { label: 'Running', color: 'text-green-400' },
  down:    { label: 'Down',    color: 'text-red-400' },
  unknown: { label: 'Unknown', color: 'text-gray-500' },
};

/** Format uptime_seconds to "Xh Ym" */
function formatUptime(seconds: number): string {
  if (seconds < 0 || !Number.isFinite(seconds)) return '--';
  if (seconds < 60) return `${Math.floor(seconds)}s`;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

/** Format ISO timestamp to relative time (e.g., "2m ago") */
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

/**
 * Sort servers: down first, then by error count descending, then by name.
 */
function sortServers(servers: ServerHealthType[]): ServerHealthType[] {
  return [...servers].sort((a, b) => {
    // Down servers first
    const aDown = a.status === 'down' ? 0 : 1;
    const bDown = b.status === 'down' ? 0 : 1;
    if (aDown !== bDown) return aDown - bDown;

    // Then by error count descending
    if (b.error_count !== a.error_count) return b.error_count - a.error_count;

    // Then alphabetical
    return a.server_name.localeCompare(b.server_name);
  });
}

export default function ServerHealth() {
  const [servers, setServers] = useState<ServerHealthType[]>([]);
  const [loading, setLoading] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Fetch server status
  useEffect(() => {
    let cancelled = false;

    async function fetchStatus() {
      try {
        if (window.mcpmon) {
          const data = await window.mcpmon.getServerStatus();
          if (!cancelled) {
            setServers(data);
          }
        }
      } catch (err) {
        console.error('[ServerHealth] Failed to fetch server status:', err);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    // Initial fetch
    fetchStatus();

    // Poll every 5 seconds
    intervalRef.current = setInterval(fetchStatus, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  // Also subscribe to live status updates
  useEffect(() => {
    if (!window.mcpmon) return;

    window.mcpmon.onServerStatus((status: ServerHealthType[]) => {
      setServers(status);
      setLoading(false);
    });
  }, []);

  const sortedServers = sortServers(servers);

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-800 shrink-0">
        <Server className="h-4 w-4 text-gray-400" />
        <h2 className="text-sm font-semibold text-gray-200">Server Health</h2>
        <span className="text-xs text-gray-500 font-mono ml-2">
          {servers.length} server{servers.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Server cards — scrollable area */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        {loading && (
          <div className="flex items-center justify-center py-8 text-gray-500 text-sm">
            Loading server status...
          </div>
        )}

        {!loading && sortedServers.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-gray-600">
            <Server className="h-8 w-8 mb-2 opacity-40" />
            <p className="text-sm">No servers detected yet</p>
            <p className="text-xs mt-1">
              Server health will appear here as MCP servers are discovered
            </p>
          </div>
        )}

        <div className="grid gap-2">
          {sortedServers.map((server) => {
            const statusInfo = STATUS_TEXT[server.status];

            return (
              <div
                key={server.server_name}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors',
                  server.status === 'down'
                    ? 'border-red-500/30 bg-red-500/5'
                    : 'border-gray-800 bg-gray-900/50 hover:bg-gray-800/50',
                )}
              >
                {/* Status dot */}
                <span
                  className={cn(
                    'h-2.5 w-2.5 rounded-full shrink-0',
                    STATUS_DOT[server.status],
                  )}
                  title={`Status: ${server.status}`}
                />

                {/* Server name + status text */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-gray-100 truncate">
                      {server.server_name}
                    </span>
                    <span className={cn('text-xs', statusInfo.color)}>
                      {statusInfo.label}
                    </span>
                  </div>
                </div>

                {/* Stats row */}
                <div className="flex items-center gap-3 shrink-0">
                  {/* Uptime */}
                  <div className="flex items-center gap-1 text-xs text-gray-500" title="Uptime">
                    <Clock className="h-3 w-3" />
                    <span className="font-mono">{formatUptime(server.uptime_seconds)}</span>
                  </div>

                  {/* Error count */}
                  <div
                    className={cn(
                      'flex items-center gap-1 text-xs',
                      server.error_count > 0 ? 'text-red-400' : 'text-gray-600',
                    )}
                    title="Error count"
                  >
                    <AlertTriangle className="h-3 w-3" />
                    {server.error_count > 0 ? (
                      <span className="font-mono px-1 py-0.5 rounded bg-red-500/20 text-red-400 text-[10px] font-semibold">
                        {server.error_count}
                      </span>
                    ) : (
                      <span className="font-mono">0</span>
                    )}
                  </div>

                  {/* Total messages */}
                  <div className="flex items-center gap-1 text-xs text-gray-500" title="Total messages">
                    <MessageSquare className="h-3 w-3" />
                    <span className="font-mono">{server.total_messages}</span>
                  </div>

                  {/* Last event */}
                  <div className="flex items-center gap-1 text-xs text-gray-600" title="Last event">
                    <Activity className="h-3 w-3" />
                    <span className="font-mono">
                      {server.last_event_at
                        ? formatRelativeTime(server.last_event_at)
                        : '--'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

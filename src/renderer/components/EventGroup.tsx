// src/renderer/components/EventGroup.tsx
// Collapsible group for a single MCP server — shows server name, status dot,
// event count, last event time. Auto-expands on error/crash. Uses Radix Collapsible.

import { useState, useEffect, useCallback, useMemo } from 'react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronRight, Server } from 'lucide-react';
import { cn } from '../lib/utils';
import EventLine from './EventLine';
import type { McpEvent, EventSeverity, ServerStatus } from '../../shared/types';

/** Max events to render per group to prevent DOM bloat */
const MAX_EVENTS_PER_GROUP = 100;

/** Status dot colors */
const STATUS_DOT: Record<ServerStatus, string> = {
  up:      'bg-green-500',
  down:    'bg-red-500',
  unknown: 'bg-gray-500',
};

/** Format ISO timestamp to short relative or HH:MM:SS */
function formatLastSeen(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffSec = Math.floor(diffMs / 1000);

    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;

    return d.toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

/** Determine if any event has error/crash severity */
function hasErrorOrCrash(events: McpEvent[]): boolean {
  return events.some(
    (e) => e.severity === 'error' || e.severity === 'crash'
  );
}

/** Infer server status from most recent events */
function inferStatus(events: McpEvent[]): ServerStatus {
  if (events.length === 0) return 'unknown';

  // Check the most recent few events for error/crash signals
  const recent = events.slice(0, 5);
  const hasRecentError = recent.some(
    (e) => e.severity === 'error' || e.severity === 'crash'
  );
  if (hasRecentError) return 'down';

  // If we have recent routine events, server is up
  const lastEvent = events[0];
  if (lastEvent) {
    const age = Date.now() - new Date(lastEvent.timestamp).getTime();
    if (age < 300_000) return 'up'; // active in last 5 minutes
  }

  return 'unknown';
}

/** Count events by severity */
function countBySeverity(events: McpEvent[]): Record<EventSeverity, number> {
  const counts: Record<EventSeverity, number> = {
    routine: 0,
    notable: 0,
    error: 0,
    crash: 0,
  };
  for (const e of events) {
    counts[e.severity]++;
  }
  return counts;
}

interface EventGroupProps {
  serverName: string;
  events: McpEvent[];
  /** Optional override for server status (from ServerHealth data) */
  status?: ServerStatus;
}

export default function EventGroup({ serverName, events, status }: EventGroupProps) {
  // Auto-expand if any event is error/crash; collapse if all routine
  const shouldAutoExpand = useMemo(() => hasErrorOrCrash(events), [events]);
  const [open, setOpen] = useState(shouldAutoExpand);

  // Re-expand when new errors arrive
  useEffect(() => {
    if (shouldAutoExpand) {
      setOpen(true);
    }
  }, [shouldAutoExpand]);

  // Keyboard shortcut: Ctrl+O to toggle (when group header is focused)
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'o') {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    },
    []
  );

  const serverStatus = status ?? inferStatus(events);
  const severityCounts = useMemo(() => countBySeverity(events), [events]);
  const lastEventTime = events.length > 0 ? events[0].timestamp : '';
  const displayEvents = events.slice(0, MAX_EVENTS_PER_GROUP);

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      {/* Group header */}
      <Collapsible.Trigger asChild>
        <button
          className={cn(
            'w-full flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            'hover:bg-gray-800/60 focus:outline-none focus:ring-1 focus:ring-gray-600',
            open && 'bg-gray-800/40',
          )}
          onKeyDown={handleKeyDown}
        >
          {/* Chevron */}
          <ChevronRight
            className={cn(
              'h-4 w-4 text-gray-500 transition-transform duration-150 shrink-0',
              open && 'rotate-90',
            )}
          />

          {/* Status dot */}
          <span
            className={cn(
              'h-2 w-2 rounded-full shrink-0',
              STATUS_DOT[serverStatus],
            )}
            title={`Status: ${serverStatus}`}
          />

          {/* Server icon + name */}
          <Server className="h-3.5 w-3.5 text-gray-500 shrink-0" />
          <span className="text-sm font-medium text-gray-100 truncate">
            {serverName}
          </span>

          {/* Severity counts (compact badges) */}
          <div className="flex items-center gap-1 ml-auto shrink-0">
            {severityCounts.crash > 0 && (
              <span className="text-[10px] font-mono px-1 rounded bg-purple-500/20 text-purple-400">
                {severityCounts.crash} crash
              </span>
            )}
            {severityCounts.error > 0 && (
              <span className="text-[10px] font-mono px-1 rounded bg-red-500/20 text-red-400">
                {severityCounts.error} err
              </span>
            )}
            {severityCounts.notable > 0 && (
              <span className="text-[10px] font-mono px-1 rounded bg-amber-500/20 text-amber-400">
                {severityCounts.notable} note
              </span>
            )}

            {/* Total count */}
            <span className="text-xs text-gray-500 font-mono ml-1">
              {events.length} evt{events.length !== 1 ? 's' : ''}
            </span>

            {/* Last event time */}
            {lastEventTime && (
              <span className="text-xs text-gray-600 ml-1">
                {formatLastSeen(lastEventTime)}
              </span>
            )}
          </div>
        </button>
      </Collapsible.Trigger>

      {/* Collapsible content — list of EventLine components */}
      <Collapsible.Content className="pl-4 border-l border-gray-800 ml-3 mt-0.5">
        {displayEvents.map((event) => (
          <EventLine key={event.id ?? `${event.timestamp}-${event.event_type}`} event={event} />
        ))}
        {events.length > MAX_EVENTS_PER_GROUP && (
          <div className="text-xs text-gray-600 px-2 py-1 italic">
            Showing {MAX_EVENTS_PER_GROUP} of {events.length} events
          </div>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

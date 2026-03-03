// src/renderer/components/EventStream.tsx
// Main event stream container — subscribes to live events via IPC,
// groups by server_name, sorts groups (errors first, then recency),
// renders EventGroup per server. Includes header bar with counts
// and filter controls for severity and source.

import { useState, useEffect, useCallback, useMemo } from 'react';
import { Activity, Filter, RefreshCw } from 'lucide-react';
import { cn } from '../lib/utils';
import EventGroup from './EventGroup';
import type { McpEvent, EventSeverity, LogSource } from '../../shared/types';

// Import types so the global Window augmentation is in scope
import '../types';

/** All severity levels for filter checkboxes */
const ALL_SEVERITIES: EventSeverity[] = ['routine', 'notable', 'error', 'crash'];

/** Source filter options */
type SourceFilter = 'all' | 'mcp_file' | 'system_log';

/** Severity checkbox styles */
const SEVERITY_CHECKBOX_STYLES: Record<EventSeverity, { active: string; dot: string }> = {
  routine:  { active: 'border-emerald-500 bg-emerald-500/20', dot: 'bg-emerald-400' },
  notable:  { active: 'border-amber-500 bg-amber-500/20',   dot: 'bg-amber-400' },
  error:    { active: 'border-red-500 bg-red-500/20',       dot: 'bg-red-400' },
  crash:    { active: 'border-purple-500 bg-purple-500/20', dot: 'bg-purple-400' },
};

/**
 * Group events by server_name into a Map, sorted most recent first per group.
 */
function groupByServer(events: McpEvent[]): Map<string, McpEvent[]> {
  const map = new Map<string, McpEvent[]>();
  for (const event of events) {
    const group = map.get(event.server_name);
    if (group) {
      group.push(event);
    } else {
      map.set(event.server_name, [event]);
    }
  }
  // Sort each group by timestamp descending (most recent first)
  for (const [, group] of map) {
    group.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }
  return map;
}

/**
 * Sort server groups: servers with errors/crashes first, then by most recent event.
 */
function sortedServerEntries(groups: Map<string, McpEvent[]>): [string, McpEvent[]][] {
  return Array.from(groups.entries()).sort(([, aEvents], [, bEvents]) => {
    const aHasError = aEvents.some((e) => e.severity === 'error' || e.severity === 'crash');
    const bHasError = bEvents.some((e) => e.severity === 'error' || e.severity === 'crash');

    // Errors first
    if (aHasError && !bHasError) return -1;
    if (!aHasError && bHasError) return 1;

    // Then by most recent event
    const aLatest = aEvents.length > 0 ? new Date(aEvents[0].timestamp).getTime() : 0;
    const bLatest = bEvents.length > 0 ? new Date(bEvents[0].timestamp).getTime() : 0;
    return bLatest - aLatest;
  });
}

export default function EventStream() {
  const [events, setEvents] = useState<McpEvent[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter state
  const [enabledSeverities, setEnabledSeverities] = useState<Set<EventSeverity>>(
    new Set(ALL_SEVERITIES)
  );
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [showFilters, setShowFilters] = useState(false);

  // Load initial events on mount
  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      try {
        if (window.mcpmon) {
          const initial = await window.mcpmon.getEvents({ limit: 500 });
          if (!cancelled) {
            setEvents(initial);
          }
        }
      } catch (err) {
        console.error('[EventStream] Failed to load initial events:', err);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadInitial();
    return () => { cancelled = true; };
  }, []);

  // Subscribe to live events
  useEffect(() => {
    if (!window.mcpmon) return;

    window.mcpmon.onEvent((event: McpEvent) => {
      setEvents((prev) => {
        const next = [event, ...prev];
        // Cap total stored events to prevent unbounded growth
        if (next.length > 2000) {
          return next.slice(0, 2000);
        }
        return next;
      });
    });
  }, []);

  // Toggle a severity filter
  const toggleSeverity = useCallback((severity: EventSeverity) => {
    setEnabledSeverities((prev) => {
      const next = new Set(prev);
      if (next.has(severity)) {
        // Don't allow deselecting all — keep at least one
        if (next.size > 1) {
          next.delete(severity);
        }
      } else {
        next.add(severity);
      }
      return next;
    });
  }, []);

  // Cycle source filter: all -> mcp_file -> system_log -> all
  const cycleSource = useCallback(() => {
    setSourceFilter((prev) => {
      if (prev === 'all') return 'mcp_file';
      if (prev === 'mcp_file') return 'system_log';
      return 'all';
    });
  }, []);

  // Filtered events
  const filteredEvents = useMemo(() => {
    return events.filter((e) => {
      if (!enabledSeverities.has(e.severity)) return false;
      if (sourceFilter !== 'all' && e.source !== sourceFilter) return false;
      return true;
    });
  }, [events, enabledSeverities, sourceFilter]);

  // Grouped and sorted
  const serverGroups = useMemo(() => {
    const groups = groupByServer(filteredEvents);
    return sortedServerEntries(groups);
  }, [filteredEvents]);

  // Stats
  const totalEvents = filteredEvents.length;
  const activeServers = serverGroups.length;
  const errorCount = filteredEvents.filter(
    (e) => e.severity === 'error' || e.severity === 'crash'
  ).length;

  // Source filter label
  const sourceLabel: Record<SourceFilter, string> = {
    all: 'All sources',
    mcp_file: 'MCP files',
    system_log: 'System log',
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header bar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-800 shrink-0">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-gray-400" />
          <h2 className="text-sm font-semibold text-gray-200">Event Stream</h2>

          {/* Stats badges */}
          <span className="text-xs text-gray-500 font-mono ml-2">
            {totalEvents} event{totalEvents !== 1 ? 's' : ''}
          </span>
          <span className="text-xs text-gray-600">|</span>
          <span className="text-xs text-gray-500 font-mono">
            {activeServers} server{activeServers !== 1 ? 's' : ''}
          </span>
          {errorCount > 0 && (
            <>
              <span className="text-xs text-gray-600">|</span>
              <span className="text-xs font-mono text-red-400">
                {errorCount} error{errorCount !== 1 ? 's' : ''}
              </span>
            </>
          )}
        </div>

        {/* Filter toggle button */}
        <button
          onClick={() => setShowFilters((prev) => !prev)}
          className={cn(
            'flex items-center gap-1 text-xs px-2 py-1 rounded transition-colors',
            showFilters
              ? 'bg-gray-700 text-gray-200'
              : 'text-gray-500 hover:text-gray-300 hover:bg-gray-800',
          )}
          title="Toggle filters"
        >
          <Filter className="h-3 w-3" />
          <span>Filters</span>
        </button>
      </div>

      {/* Filter controls (collapsible) */}
      {showFilters && (
        <div className="flex items-center gap-3 px-3 py-2 border-b border-gray-800/60 bg-gray-900/50 shrink-0">
          {/* Severity checkboxes */}
          <span className="text-xs text-gray-500">Severity:</span>
          <div className="flex items-center gap-1.5">
            {ALL_SEVERITIES.map((sev) => {
              const isActive = enabledSeverities.has(sev);
              const styles = SEVERITY_CHECKBOX_STYLES[sev];
              return (
                <button
                  key={sev}
                  onClick={() => toggleSeverity(sev)}
                  className={cn(
                    'flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border transition-colors',
                    isActive
                      ? styles.active
                      : 'border-gray-700 text-gray-600 hover:border-gray-600',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      isActive ? styles.dot : 'bg-gray-600',
                    )}
                  />
                  {sev}
                </button>
              );
            })}
          </div>

          {/* Source toggle */}
          <span className="text-xs text-gray-600 ml-2">|</span>
          <span className="text-xs text-gray-500">Source:</span>
          <button
            onClick={cycleSource}
            className="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border border-gray-700 text-gray-400 hover:border-gray-600 hover:text-gray-300 transition-colors"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            {sourceLabel[sourceFilter]}
          </button>
        </div>
      )}

      {/* Event groups — scrollable area */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
        {loading && (
          <div className="flex items-center justify-center py-8 text-gray-500 text-sm">
            Loading events...
          </div>
        )}

        {!loading && serverGroups.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-gray-600">
            <Activity className="h-8 w-8 mb-2 opacity-40" />
            <p className="text-sm">No events yet</p>
            <p className="text-xs mt-1">
              Events will appear here as MCP servers generate traffic
            </p>
          </div>
        )}

        {serverGroups.map(([serverName, groupEvents]) => (
          <EventGroup
            key={serverName}
            serverName={serverName}
            events={groupEvents}
          />
        ))}
      </div>
    </div>
  );
}

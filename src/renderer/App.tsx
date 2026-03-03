// src/renderer/App.tsx
// Main application layout with three-tab navigation using Radix Tabs.
// Tabs: Events, Health, Diagnoses — each with count badges.
// Inactive tabs use display:none to preserve state (no unmount).

import { useState, useEffect } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Activity, Server, Brain } from 'lucide-react';
import { cn } from './lib/utils';
import EventStream from './components/EventStream';
import ServerHealth from './components/ServerHealth';
import DiagnosisPanel from './components/DiagnosisPanel';
import type { McpEvent, Diagnosis, ServerHealth as ServerHealthType } from '../shared/types';

// Import types so the global Window augmentation is in scope
import './types';

export default function App() {
  const [eventCount, setEventCount] = useState(0);
  const [serverCount, setServerCount] = useState(0);
  const [diagnosisCount, setDiagnosisCount] = useState(0);

  // Track counts from IPC subscriptions for tab badges
  useEffect(() => {
    if (!window.mcpmon) return;

    // Load initial event count
    window.mcpmon.getEvents({ limit: 1 }).then((events) => {
      // We can't get total count from a limit:1 query easily,
      // so we just track from the stream going forward.
    }).catch(() => {});

    // Load initial server count
    window.mcpmon.getServerStatus().then((servers) => {
      setServerCount(servers.length);
    }).catch(() => {});

    // Subscribe to live events for count
    window.mcpmon.onEvent((_event: McpEvent) => {
      setEventCount((prev) => prev + 1);
    });

    // Subscribe to live server status for count
    window.mcpmon.onServerStatus((status: ServerHealthType[]) => {
      setServerCount(status.length);
    });

    // Subscribe to live diagnoses for count
    window.mcpmon.onDiagnosis((_diagnosis: Diagnosis) => {
      setDiagnosisCount((prev) => prev + 1);
    });
  }, []);

  return (
    <div className="dark min-h-screen h-screen bg-gray-950 text-gray-100 flex flex-col">
      {/* Title bar */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-800 shrink-0">
        <Activity className="h-5 w-5 text-emerald-400" />
        <h1 className="text-lg font-bold text-gray-100">mcpmon</h1>
        <span className="text-xs text-gray-600 ml-1">MCP Traffic Monitor</span>
      </div>

      {/* Tabbed content */}
      <Tabs.Root defaultValue="events" className="flex-1 flex flex-col min-h-0">
        <Tabs.List className="flex items-center gap-0 px-2 border-b border-gray-800 shrink-0 bg-gray-950">
          <Tabs.Trigger
            value="events"
            className={cn(
              'flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors',
              'border-b-2 border-transparent',
              'text-gray-500 hover:text-gray-300',
              'data-[state=active]:text-gray-100 data-[state=active]:border-emerald-400',
            )}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Events</span>
            {eventCount > 0 && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-gray-800 text-gray-400 ml-1">
                {eventCount > 999 ? '999+' : eventCount}
              </span>
            )}
          </Tabs.Trigger>

          <Tabs.Trigger
            value="health"
            className={cn(
              'flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors',
              'border-b-2 border-transparent',
              'text-gray-500 hover:text-gray-300',
              'data-[state=active]:text-gray-100 data-[state=active]:border-green-400',
            )}
          >
            <Server className="h-3.5 w-3.5" />
            <span>Health</span>
            {serverCount > 0 && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-gray-800 text-gray-400 ml-1">
                {serverCount}
              </span>
            )}
          </Tabs.Trigger>

          <Tabs.Trigger
            value="diagnoses"
            className={cn(
              'flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-colors',
              'border-b-2 border-transparent',
              'text-gray-500 hover:text-gray-300',
              'data-[state=active]:text-gray-100 data-[state=active]:border-purple-400',
            )}
          >
            <Brain className="h-3.5 w-3.5" />
            <span>Diagnoses</span>
            {diagnosisCount > 0 && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-gray-800 text-gray-400 ml-1">
                {diagnosisCount > 999 ? '999+' : diagnosisCount}
              </span>
            )}
          </Tabs.Trigger>
        </Tabs.List>

        {/* Tab content — forceMount + hidden to preserve state */}
        <Tabs.Content value="events" forceMount className="flex-1 min-h-0 data-[state=inactive]:hidden">
          <EventStream />
        </Tabs.Content>

        <Tabs.Content value="health" forceMount className="flex-1 min-h-0 data-[state=inactive]:hidden">
          <ServerHealth />
        </Tabs.Content>

        <Tabs.Content value="diagnoses" forceMount className="flex-1 min-h-0 data-[state=inactive]:hidden">
          <DiagnosisPanel />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

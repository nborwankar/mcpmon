import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('mcpmon', {
  onEvent: (callback: (event: unknown) => void) =>
    ipcRenderer.on('mcp-event', (_e, data) => callback(data)),
  onDiagnosis: (callback: (diagnosis: unknown) => void) =>
    ipcRenderer.on('mcp-diagnosis', (_e, data) => callback(data)),
  onServerStatus: (callback: (status: unknown) => void) =>
    ipcRenderer.on('server-status', (_e, data) => callback(data)),
  getEvents: (filter?: unknown) => ipcRenderer.invoke('get-events', filter),
  getServerStatus: () => ipcRenderer.invoke('get-server-status'),
  submitFeedback: (diagnosisId: number, helpful: boolean, note?: string) =>
    ipcRenderer.invoke('submit-feedback', diagnosisId, helpful, note),
});

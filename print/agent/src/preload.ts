import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('agentApi', {
  getState: () => ipcRenderer.invoke('agent:get-state'),
  listPrinters: () => ipcRenderer.invoke('agent:list-printers'),
  pair: (payload: { serverUrl: string; pairingCode: string }) =>
    ipcRenderer.invoke('agent:pair', payload),
  saveSettings: (payload: {
    selectedWindowsPrinter: string;
    autoStart: boolean;
    paused: boolean;
  }) => ipcRenderer.invoke('agent:save-settings', payload),
  sendTestPrint: () => ipcRenderer.invoke('agent:test-print'),
  unpair: () => ipcRenderer.invoke('agent:unpair'),
  openVirtualOutputFolder: () => ipcRenderer.invoke('agent:open-output-folder'),
  onStateChanged: (cb: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => cb(state);
    ipcRenderer.on('agent:state-changed', listener);
    return () => ipcRenderer.removeListener('agent:state-changed', listener);
  },
});

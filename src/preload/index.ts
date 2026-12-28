import { contextBridge, ipcRenderer } from 'electron';
import type { ScanProgressEvent, VidHubApi } from '../shared/types';

const api: VidHubApi = {
  listSources: () => ipcRenderer.invoke('sources:list'),
  addSource: (input) => ipcRenderer.invoke('sources:add', input),
  updateSource: (id, patch) => ipcRenderer.invoke('sources:update', id, patch),
  deleteSource: (id) => ipcRenderer.invoke('sources:delete', id),
  testSource: (input) => ipcRenderer.invoke('sources:test', input),
  browseSource: (sourceId, folderIdOrPath) => ipcRenderer.invoke('sources:browse', sourceId, folderIdOrPath),
  scanSource: (sourceId, folderIdOrPath) => ipcRenderer.invoke('sources:scan', sourceId, folderIdOrPath),

  guangyaStartQrLogin: () => ipcRenderer.invoke('guangya:qr-start'),
  guangyaPollQrLogin: (sessionId) => ipcRenderer.invoke('guangya:qr-poll', sessionId),
  guangyaCancelQrLogin: (sessionId) => ipcRenderer.invoke('guangya:qr-cancel', sessionId),

  embyAuthenticate: (input) => ipcRenderer.invoke('emby:authenticate', input),

  pickLocalDirectory: () => ipcRenderer.invoke('dialog:pick-dir'),
  pickExecutableFile: () => ipcRenderer.invoke('dialog:pick-exe'),

  getLibrary: () => ipcRenderer.invoke('library:get'),
  scrapeAllMissing: (sourceId) => ipcRenderer.invoke('library:scrape-all', sourceId),
  scrapeItem: (mediaId) => ipcRenderer.invoke('library:scrape-item', mediaId),
  searchMetadata: (query, mediaType) => ipcRenderer.invoke('metadata:search', query, mediaType),
  applyMetadataCandidate: (mediaId, candidate) => ipcRenderer.invoke('metadata:apply', mediaId, candidate),

  preparePlayback: (mediaId) => ipcRenderer.invoke('playback:prepare', mediaId),
  getDirectLink: (mediaId) => ipcRenderer.invoke('playback:direct-link', mediaId),
  launchMpv: (mediaId) => ipcRenderer.invoke('playback:launch-mpv', mediaId),
  detectMpv: () => ipcRenderer.invoke('playback:detect-mpv'),
  updateProgress: (mediaId, positionSec, durationSec) =>
    ipcRenderer.invoke('playback:progress', mediaId, positionSec, durationSec),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  clearPosterCache: () => ipcRenderer.invoke('settings:clear-poster-cache'),

  onScanProgress: (cb: (event: ScanProgressEvent) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: ScanProgressEvent) => cb(data);
    ipcRenderer.on('scan:progress', listener);
    return () => {
      ipcRenderer.removeListener('scan:progress', listener);
    };
  },
};

contextBridge.exposeInMainWorld('vidhub', api);

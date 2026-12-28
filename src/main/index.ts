import crypto from 'node:crypto';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type {
  AppSettings,
  MediaItem,
  MediaSource,
  MediaType,
  MetadataSearchCandidate,
  MpvControlCommand,
  PlaybackSession,
  SourceConfig,
  SourceType,
  SubtitleTrack,
  SyncConfig,
  ViewportBounds,
  WatchProgress,
} from '../shared/types';
import { candidateToMetadata, MetadataManager } from './metadata/metadata-manager';
import { EmbeddedMpvManager } from './mpv-embedded';
import { detectMpvBinary, launchMpvPlayer } from './mpv-launcher';
import { getProvider } from './providers';
import { authenticateEmby } from './providers/emby';
import { cancelGuangyaQrLogin, pollGuangyaQrLogin, startGuangyaQrLogin } from './providers/guangya';
import { LibraryScanner } from './scanner';
import { AppStore } from './store';
import { resolveFinalRedirectUrl, StreamProxyServer } from './stream-proxy';
import { SyncManager } from './sync/sync-manager';

let mainWindow: BrowserWindow | null = null;
let store: AppStore;
let proxyServer: StreamProxyServer;
let metadataManager: MetadataManager;
let scanner: LibraryScanner;
let embeddedMpv: EmbeddedMpvManager;
let syncManager: SyncManager;

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL) || !app.isPackaged;

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#090b10',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (isDev && process.env.NODE_ENV !== 'production') {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
    try {
      await mainWindow.loadURL(devUrl);
    } catch {
      await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
    }
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function hydrateItem(item: MediaItem): MediaItem {
  const source = store.getSource(item.sourceId);
  return metadataManager.hydrateItemForRenderer(item, source);
}

async function preparePlaybackSession(mediaId: string): Promise<PlaybackSession> {
  const item = store.getItem(mediaId);
  if (!item) throw new Error('找不到对应的媒体记录');
  const source = store.getSource(item.sourceId);
  if (!source) throw new Error('对应的媒体源已被移除');

  const provider = getProvider(source.type);
  const resolved = await provider.resolveStream(source, item.remoteId, item.remotePath, {
    onSourceConfigUpdated: async (s) => {
      await store.upsertSource(s);
    },
  });

  let finalDirectUrl = resolved.url;
  let finalDirectHeaders = resolved.headers;
  let cachedFinal:
    | { url: string; headers: Record<string, string>; redirected: boolean; expiresAt: number }
    | undefined;

  if (resolved.kind === 'remote' && resolved.url) {
    const probed = await resolveFinalRedirectUrl(resolved.url, resolved.headers);
    finalDirectUrl = probed.url;
    finalDirectHeaders = probed.headers;
    cachedFinal = {
      ...probed,
      expiresAt: Date.now() + 8 * 60 * 1000,
    };
  }

  const streamUrl = proxyServer.registerStream({
    kind: resolved.kind,
    url: resolved.url,
    filePath: resolved.filePath,
    headers: resolved.headers,
    mimeType: resolved.mimeType,
    cachedFinal,
  });

  const subtitles: SubtitleTrack[] = [];
  if (item.subtitles?.length) {
    for (const sub of item.subtitles) {
      try {
        const subStream = await provider.resolveStream(source, sub.remoteId, sub.remotePath);
        const subUrl = proxyServer.registerSubtitle({
          kind: subStream.kind,
          url: subStream.url,
          filePath: subStream.filePath,
          headers: subStream.headers,
          format: sub.format,
        });
        subtitles.push({
          id: sub.remoteId,
          label: sub.name,
          format: sub.format,
          url: subUrl,
        });
      } catch {
        // skip broken subtitle track
      }
    }
  }

  const prog = store.getProgress(mediaId);
  const resumePositionSec = prog && !prog.completed && prog.positionSec > 5 ? prog.positionSec : 0;
  const hydrated = hydrateItem(item);

  const epTag =
    hydrated.metadata.season !== undefined && hydrated.metadata.episode !== undefined
      ? `S${String(hydrated.metadata.season).padStart(2, '0')}E${String(hydrated.metadata.episode).padStart(2, '0')}`
      : undefined;
  const subtitleText = [epTag, hydrated.metadata.episodeTitle].filter(Boolean).join(' · ') || hydrated.fileName;

  return {
    mediaId,
    streamUrl,
    directUrl: finalDirectUrl,
    directHeaders: finalDirectHeaders,
    localFilePath: resolved.kind === 'local' ? resolved.filePath : undefined,
    mimeType: resolved.mimeType,
    subtitles,
    resumePositionSec,
    title: hydrated.metadata.title,
    subtitle: subtitleText,
    posterUrl: hydrated.metadata.posterUrl,
  };
}

async function saveAndSyncProgress(
  mediaId: string,
  positionSec: number,
  durationSec: number,
): Promise<WatchProgress> {
  const completed = durationSec > 0 && positionSec / durationSec >= 0.92;
  const record: WatchProgress = {
    mediaId,
    positionSec: Math.max(0, Math.floor(positionSec)),
    durationSec: Math.max(0, Math.floor(durationSec)),
    completed,
    updatedAt: Date.now(),
  };
  await store.setProgress(record);
  syncManager?.scheduleAutoPush();

  const item = store.getItem(mediaId);
  if (item) {
    const source = store.getSource(item.sourceId);
    if (source) {
      const provider = getProvider(source.type);
      if (provider.reportProgress) {
        provider.reportProgress(source, item.remoteId, record.positionSec, record.durationSec, completed).catch(() => {});
      }
    }
  }
  return record;
}

function registerIpcHandlers(): void {
  // Sources
  ipcMain.handle('sources:list', () => store.listSources());

  ipcMain.handle(
    'sources:add',
    async (_ev, input: { name: string; type: SourceType; config: SourceConfig }) => {
      const source: MediaSource = {
        id: crypto.randomUUID(),
        name: input.name.trim(),
        type: input.type,
        config: input.config,
        createdAt: Date.now(),
      };
      const saved = await store.upsertSource(source);
      syncManager.scheduleAutoPush();
      return saved;
    },
  );

  ipcMain.handle(
    'sources:update',
    async (_ev, id: string, patch: { name?: string; config?: SourceConfig }) => {
      const existing = store.getSource(id);
      if (!existing) throw new Error('媒体源不存在');
      const updated: MediaSource = {
        ...existing,
        name: patch.name !== undefined ? patch.name.trim() : existing.name,
        config: patch.config !== undefined ? patch.config : existing.config,
      };
      const saved = await store.upsertSource(updated);
      syncManager.scheduleAutoPush();
      return saved;
    },
  );

  ipcMain.handle('sources:delete', async (_ev, id: string) => {
    await store.deleteSource(id);
    syncManager.scheduleAutoPush();
  });

  ipcMain.handle('sources:test', async (_ev, input: { type: SourceType; config: SourceConfig }) => {
    const provider = getProvider(input.type);
    return provider.testConnection(input.config);
  });

  ipcMain.handle(
    'sources:browse-preview',
    async (_ev, input: { type: SourceType; config: SourceConfig; folderIdOrPath?: string }) => {
      const provider = getProvider(input.type);
      const tempSource: MediaSource = {
        id: 'preview',
        name: 'preview',
        type: input.type,
        config: input.config,
        createdAt: Date.now(),
      };
      // For Guangya preview, pass '' when folderIdOrPath is undefined so user browses real folders instead of '*'
      const target =
        input.folderIdOrPath !== undefined
          ? input.folderIdOrPath
          : input.type === 'guangya'
            ? ''
            : input.type === 'pan123'
              ? '0'
              : input.type === 'webdav'
                ? '/'
                : undefined;
      return provider.listDirectory(tempSource, target);
    },
  );

  ipcMain.handle('sources:browse', async (_ev, sourceId: string, folderIdOrPath?: string) => {
    const source = store.getSource(sourceId);
    if (!source) throw new Error('媒体源不存在');
    const provider = getProvider(source.type);
    return provider.listDirectory(source, folderIdOrPath, {
      onSourceConfigUpdated: async (s) => {
        await store.upsertSource(s);
      },
    });
  });

  ipcMain.handle('sources:scan', async (_ev, sourceId: string, folderIdOrPath?: string) => {
    const source = store.getSource(sourceId);
    if (!source) throw new Error('媒体源不存在');
    return scanner.scanSource(source, folderIdOrPath);
  });

  // Guangya OAuth QR
  ipcMain.handle('guangya:qr-start', () => startGuangyaQrLogin());
  ipcMain.handle('guangya:qr-poll', (_ev, sessionId: string) => pollGuangyaQrLogin(sessionId));
  ipcMain.handle('guangya:qr-cancel', (_ev, sessionId: string) => {
    cancelGuangyaQrLogin(sessionId);
  });

  // Emby auth
  ipcMain.handle(
    'emby:authenticate',
    (_ev, input: { serverUrl: string; username: string; password: string }) =>
      authenticateEmby(input),
  );

  // Dialogs
  ipcMain.handle('dialog:pick-dir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: '选择本地视频文件夹',
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('dialog:pick-exe', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      title: '选择 mpv 可执行文件',
      filters: process.platform === 'win32' ? [{ name: 'Executable', extensions: ['exe'] }] : undefined,
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  // Library & Metadata
  ipcMain.handle('library:get', () => ({
    items: store.listItems().map(hydrateItem),
    progress: store.getAllProgress(),
  }));

  ipcMain.handle('library:scrape-all', async (_ev, sourceId?: string) => {
    const settings = store.getSettings();
    const targets = store
      .listItems()
      .filter((i) => (!sourceId || i.sourceId === sourceId) && !i.metadata.posterUrl);
    let scraped = 0;
    let failed = 0;
    for (let idx = 0; idx < targets.length; idx += 1) {
      const item = targets[idx];
      const source = store.getSource(item.sourceId);
      if (!source) continue;
      mainWindow?.webContents.send('scan:progress', {
        sourceId: source.id,
        phase: 'scraping',
        processed: idx + 1,
        total: targets.length,
        currentItem: item.metadata.title,
      });
      try {
        const res = await metadataManager.scrapeItem(item, source, settings);
        await store.upsertItem(res);
        scraped += 1;
      } catch {
        failed += 1;
      }
    }
    mainWindow?.webContents.send('scan:progress', {
      sourceId: sourceId || 'all',
      phase: 'done',
      processed: targets.length,
      total: targets.length,
    });
    return { scraped, failed };
  });

  ipcMain.handle('library:scrape-item', async (_ev, mediaId: string) => {
    const item = store.getItem(mediaId);
    if (!item) throw new Error('媒体不存在');
    const source = store.getSource(item.sourceId);
    if (!source) throw new Error('媒体源不存在');
    const res = await metadataManager.scrapeItem(item, source, store.getSettings());
    await store.upsertItem(res);
    return hydrateItem(res);
  });

  ipcMain.handle('metadata:search', async (_ev, query: string, mediaType: MediaType = 'unknown') => {
    return metadataManager.searchAllSources(query, mediaType, undefined, store.getSettings());
  });

  ipcMain.handle(
    'metadata:apply',
    async (_ev, mediaId: string, candidate: MetadataSearchCandidate) => {
      const item = store.getItem(mediaId);
      if (!item) throw new Error('媒体不存在');
      const patch = candidateToMetadata(candidate);
      const updated: MediaItem = {
        ...item,
        metadata: {
          ...item.metadata,
          ...patch,
          scrapedAt: Date.now(),
        },
        updatedAt: Date.now(),
      };
      await store.upsertItem(updated);
      return hydrateItem(updated);
    },
  );

  // Playback
  ipcMain.handle('playback:prepare', (_ev, mediaId: string) => preparePlaybackSession(mediaId));

  ipcMain.handle('playback:direct-link', async (_ev, mediaId: string) => {
    const session = await preparePlaybackSession(mediaId);
    if (session.localFilePath) {
      return { url: session.localFilePath, isLocal: true };
    }
    return {
      url: session.directUrl || session.streamUrl,
      headers: session.directHeaders,
      isLocal: false,
    };
  });

  ipcMain.handle('playback:detect-mpv', () => detectMpvBinary(store.getSettings().mpvPath));

  ipcMain.handle('playback:launch-mpv', async (_ev, mediaId: string) => {
    const settings = store.getSettings();
    const detected = await detectMpvBinary(settings.mpvPath);
    if (!detected.found || !detected.path) {
      return {
        ok: false,
        message: '未检测到 mpv，请在「设置」中配置 mpv 可执行文件路径或先安装 mpv',
      };
    }
    const session = await preparePlaybackSession(mediaId);
    // Prefer zero-proxy direct target (local file or resolved final CDN URL) for 4K HDR streaming
    const mpvTarget = session.localFilePath || session.directUrl || session.streamUrl;
    const isDirectRemote = Boolean(!session.localFilePath && session.directUrl);
    launchMpvPlayer({
      mpvBin: detected.path,
      streamUrl: mpvTarget,
      headers: isDirectRemote ? session.directHeaders : undefined,
      title: session.subtitle ? `${session.title} - ${session.subtitle}` : session.title,
      resumePositionSec: session.resumePositionSec,
      subtitles: session.subtitles,
      settings,
      onProgress: (pos, dur) => {
        saveAndSyncProgress(mediaId, pos, dur).catch(() => {});
      },
    });
    return {
      ok: true,
      message: isDirectRemote
        ? `已通过 CDN 直链调用 mpv 播放 ${session.title}`
        : `已调用 mpv 播放 ${session.title}`,
    };
  });

  ipcMain.handle(
    'playback:mpv-start-embedded',
    async (_ev, mediaId: string, bounds: ViewportBounds) => {
      const session = await preparePlaybackSession(mediaId);
      return embeddedMpv.start(session, bounds, store.getSettings());
    },
  );

  ipcMain.handle('playback:mpv-set-bounds', (_ev, bounds: ViewportBounds) => {
    embeddedMpv.setViewportBounds(bounds);
  });

  ipcMain.handle('playback:mpv-command', (_ev, cmd: MpvControlCommand) => {
    embeddedMpv.sendCommand(cmd);
  });

  ipcMain.handle('playback:mpv-stop', () => embeddedMpv.stop());

  ipcMain.handle('playback:mpv-popout', () => embeddedMpv.popOutExternal());

  ipcMain.handle(
    'playback:progress',
    (_ev, mediaId: string, positionSec: number, durationSec: number) =>
      saveAndSyncProgress(mediaId, positionSec, durationSec),
  );

  // Settings
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', async (_ev, patch: Partial<AppSettings>) => {
    const saved = await store.saveSettings(patch);
    syncManager.scheduleAutoPush();
    return saved;
  });
  ipcMain.handle('settings:clear-poster-cache', () => proxyServer.clearImageCache());

  // Multi-device encrypted sync
  ipcMain.handle('sync:push', (_ev, overrideConfig?: SyncConfig) => syncManager.push(overrideConfig));
  ipcMain.handle('sync:pull', (_ev, overrideConfig?: SyncConfig) => syncManager.pull(overrideConfig));
  ipcMain.handle('sync:test', (_ev, config: SyncConfig) => syncManager.testConnection(config));

  ipcMain.handle('sync:export-file', async (_ev, passphrase: string) => {
    if (!mainWindow) return { ok: false, message: '窗口未就绪' };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Open VidHub 加密同步配置包',
      defaultPath: 'open-vidhub-accounts.ovhsync',
      filters: [{ name: 'Open VidHub Sync File', extensions: ['ovhsync', 'json'] }],
    });
    if (res.canceled || !res.filePath) {
      return { ok: false, message: '已取消导出' };
    }
    return syncManager.exportToFile(res.filePath, passphrase);
  });

  ipcMain.handle('sync:import-file', async (_ev, passphrase: string) => {
    if (!mainWindow) return { ok: false, message: '窗口未就绪' };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入 Open VidHub 加密同步配置包',
      properties: ['openFile'],
      filters: [{ name: 'Open VidHub Sync File', extensions: ['ovhsync', 'json'] }],
    });
    if (res.canceled || !res.filePaths[0]) {
      return { ok: false, message: '已取消导入' };
    }
    return syncManager.importFromFile(res.filePaths[0], passphrase);
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  store = new AppStore(userDataDir);
  await store.init();

  proxyServer = new StreamProxyServer(path.join(userDataDir, 'cache'));
  await proxyServer.start();

  metadataManager = new MetadataManager(proxyServer);
  scanner = new LibraryScanner(store, metadataManager, (ev) => {
    mainWindow?.webContents.send('scan:progress', ev);
  });
  embeddedMpv = new EmbeddedMpvManager(
    () => mainWindow,
    (mpvState) => {
      mainWindow?.webContents.send('mpv:state', mpvState);
    },
    (mediaId, pos, dur) => {
      saveAndSyncProgress(mediaId, pos, dur).catch(() => {});
    },
  );

  syncManager = new SyncManager(store);

  registerIpcHandlers();
  await createWindow();

  // Silently sync from cloud on startup if configured
  syncManager.autoSyncOnStartup().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  embeddedMpv?.stop().catch(() => {});
  proxyServer?.stop().catch(() => {});
});

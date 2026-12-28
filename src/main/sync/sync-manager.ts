import fs from 'node:fs/promises';
import type {
  AppSettings,
  MediaSource,
  SyncConfig,
  SyncOperationResult,
  WatchProgress,
} from '../../shared/types';
import type { AppStore } from '../store';
import { decryptSyncPayload, encryptSyncPayload } from './crypto';

const SYNC_FILENAME = 'open-vidhub-sync.enc.json';

export interface SyncSnapshotPayload {
  schemaVersion: 1;
  exportedAt: number;
  /** Cloud / server media sources (excludes machine-local paths) */
  sources: MediaSource[];
  /** Shared preferences (excludes machine-specific mpvPath and sync credentials) */
  sharedSettings: Partial<AppSettings>;
  /** Watch progress keyed by mediaId */
  progress?: Record<string, WatchProgress>;
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  backend: 'none',
  passphrase: '',
  autoSyncOnStartup: true,
  autoPushOnChange: true,
  includeProgress: true,
  webdavUrl: 'https://webdav.123pan.cn/webdav',
  webdavUsername: '',
  webdavPassword: '',
  webdavRemotePath: `/OpenVidHub/${SYNC_FILENAME}`,
  githubToken: '',
  gistId: '',
};

export function buildSyncPayload(store: AppStore, includeProgress: boolean): SyncSnapshotPayload {
  const allSources = store.listSources().filter((s) => s.type !== 'local');
  const settings = store.getSettings();

  const sharedSettings: Partial<AppSettings> = {
    posterPriority: settings.posterPriority,
    tmdbApiKey: settings.tmdbApiKey,
    tmdbApiBaseUrl: settings.tmdbApiBaseUrl,
    tmdbImageBaseUrl: settings.tmdbImageBaseUrl,
    enableBangumi: settings.enableBangumi,
    enableDouban: settings.enableDouban,
    enableNfo: settings.enableNfo,
    enableCloudThumbnails: settings.enableCloudThumbnails,
    preferredPlayer: settings.preferredPlayer,
    mpvDisplayMode: settings.mpvDisplayMode,
    mpvVo: settings.mpvVo,
    mpvHwdec: settings.mpvHwdec,
    mpvHdrMode: settings.mpvHdrMode,
    autoScrapeOnScan: settings.autoScrapeOnScan,
  };

  return {
    schemaVersion: 1,
    exportedAt: Date.now(),
    sources: allSources,
    sharedSettings,
    progress: includeProgress ? store.getAllProgress() : undefined,
  };
}

/**
 * Pure conflict-free merge helper:
 * - Merges cloud sources by id (preserves local-only folder sources)
 * - Merges shared preferences (preserves device-specific mpvPath and sync backend config)
 * - Merges watch progress by keeping the newest updatedAt per mediaId
 */
export function mergeSnapshotIntoState(
  current: {
    sources: MediaSource[];
    progress: Record<string, WatchProgress>;
    settings: AppSettings;
  },
  incoming: SyncSnapshotPayload,
): {
  sources: MediaSource[];
  progress: Record<string, WatchProgress>;
  settings: AppSettings;
  importedSources: number;
  mergedProgress: number;
} {
  const sourceMap = new Map<string, MediaSource>();
  for (const s of current.sources) {
    sourceMap.set(s.id, s);
  }
  let importedSources = 0;
  for (const remote of incoming.sources ?? []) {
    if (remote.type === 'local') continue;
    const local = sourceMap.get(remote.id);
    if (!local) {
      sourceMap.set(remote.id, remote);
      importedSources += 1;
    } else {
      // Remote account tokens / configs win on pull so re-authenticated devices propagate cleanly
      sourceMap.set(remote.id, {
        ...local,
        ...remote,
        lastSyncedAt: Math.max(local.lastSyncedAt ?? 0, remote.lastSyncedAt ?? 0) || undefined,
        itemCount: Math.max(local.itemCount ?? 0, remote.itemCount ?? 0) || undefined,
      });
      importedSources += 1;
    }
  }

  const progress: Record<string, WatchProgress> = { ...current.progress };
  let mergedProgress = 0;
  if (incoming.progress) {
    for (const [mediaId, remoteProg] of Object.entries(incoming.progress)) {
      const localProg = progress[mediaId];
      if (!localProg || remoteProg.updatedAt > localProg.updatedAt) {
        progress[mediaId] = remoteProg;
        mergedProgress += 1;
      }
    }
  }

  const settings: AppSettings = {
    ...current.settings,
    ...(incoming.sharedSettings ?? {}),
    // Always preserve this device's own mpv binary path & sync credentials
    mpvPath: current.settings.mpvPath,
    sync: current.settings.sync,
  };

  return {
    sources: [...sourceMap.values()],
    progress,
    settings,
    importedSources,
    mergedProgress,
  };
}

function buildWebDavTarget(cfg: SyncConfig): { fileUrl: string; dirUrls: string[]; headers: Record<string, string> } {
  const base = (cfg.webdavUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('请输入同步用的 WebDAV 服务器地址');
  const fullBase = /^https?:\/\//i.test(base) ? base : `https://${base}`;
  const rel = (cfg.webdavRemotePath || `/OpenVidHub/${SYNC_FILENAME}`).trim().replace(/^\/+/, '');
  const segments = rel.split('/').filter(Boolean);
  const encodedSegments = segments.map((s) => encodeURIComponent(s));

  const dirUrls: string[] = [];
  for (let i = 1; i < encodedSegments.length; i += 1) {
    dirUrls.push(`${fullBase}/${encodedSegments.slice(0, i).join('/')}/`);
  }

  const headers: Record<string, string> = {};
  if (cfg.webdavUsername || cfg.webdavPassword) {
    const token = Buffer.from(`${cfg.webdavUsername || ''}:${cfg.webdavPassword || ''}`, 'utf8').toString('base64');
    headers['Authorization'] = `Basic ${token}`;
  }

  return {
    fileUrl: `${fullBase}/${encodedSegments.join('/')}`,
    dirUrls,
    headers,
  };
}

async function webdavPush(cfg: SyncConfig, body: string): Promise<void> {
  const { fileUrl, dirUrls, headers } = buildWebDavTarget(cfg);
  // Ensure parent folders exist via MKCOL (ignore 405/301/409 already exists)
  for (const dirUrl of dirUrls) {
    await fetch(dirUrl, { method: 'MKCOL', headers }).catch(() => {});
  }
  const resp = await fetch(fileUrl, {
    method: 'PUT',
    headers: {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body,
  });
  if (!resp.ok && resp.status !== 201 && resp.status !== 204) {
    throw new Error(`WebDAV 上传同步包失败 (HTTP ${resp.status})`);
  }
}

async function webdavPull(cfg: SyncConfig): Promise<string> {
  const { fileUrl, headers } = buildWebDavTarget(cfg);
  const resp = await fetch(fileUrl, {
    method: 'GET',
    headers,
    redirect: 'follow',
  });
  if (resp.status === 404) {
    throw new Error('云端尚未找到同步记录，请先在已有账户的设备上点击「上传账户到云端」');
  }
  if (!resp.ok) {
    throw new Error(`WebDAV 拉取同步包失败 (HTTP ${resp.status})`);
  }
  return resp.text();
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'OpenVidHub/0.2',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function findExistingGistId(token: string): Promise<string | null> {
  const resp = await fetch('https://api.github.com/gists?per_page=100', {
    headers: githubHeaders(token),
  });
  if (!resp.ok) {
    throw new Error(`GitHub Gist 鉴权失败 (HTTP ${resp.status})，请检查 Token 是否勾选 gist 权限`);
  }
  const list = (await resp.json()) as Array<{ id: string; files?: Record<string, unknown> }>;
  const matched = list.find((g) => g.files && Object.prototype.hasOwnProperty.call(g.files, SYNC_FILENAME));
  return matched?.id ?? null;
}

async function gistPush(cfg: SyncConfig, body: string): Promise<string> {
  const token = (cfg.githubToken || '').trim();
  if (!token) throw new Error('请输入具有 gist 权限的 GitHub Personal Access Token');

  let gistId = (cfg.gistId || '').trim();
  if (!gistId) {
    gistId = (await findExistingGistId(token)) || '';
  }

  const payload = {
    description: 'Open VidHub Encrypted Account & Progress Sync (AES-256-GCM)',
    public: false,
    files: {
      [SYNC_FILENAME]: { content: body },
    },
  };

  const url = gistId ? `https://api.github.com/gists/${gistId}` : 'https://api.github.com/gists';
  const method = gistId ? 'PATCH' : 'POST';

  const resp = await fetch(url, {
    method,
    headers: {
      ...githubHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    throw new Error(`上传至 GitHub 私有 Gist 失败 (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as { id: string };
  return data.id;
}

async function gistPull(cfg: SyncConfig): Promise<{ content: string; gistId: string }> {
  const token = (cfg.githubToken || '').trim();
  if (!token) throw new Error('请输入 GitHub Personal Access Token');

  let gistId = (cfg.gistId || '').trim();
  if (!gistId) {
    gistId = (await findExistingGistId(token)) || '';
  }
  if (!gistId) {
    throw new Error('未在该 GitHub 账号下找到 Open VidHub 同步 Gist，请先在另一台设备上传一次');
  }

  const resp = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: githubHeaders(token),
  });
  if (!resp.ok) {
    throw new Error(`读取 GitHub Gist 失败 (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as {
    id: string;
    files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = data.files?.[SYNC_FILENAME];
  if (!file) {
    throw new Error(`Gist (${gistId}) 中不包含 ${SYNC_FILENAME}`);
  }
  if (file.truncated && file.raw_url) {
    const rawResp = await fetch(file.raw_url, { headers: githubHeaders(token) });
    if (!rawResp.ok) throw new Error(`读取完整 Gist 内容失败 (HTTP ${rawResp.status})`);
    return { content: await rawResp.text(), gistId: data.id };
  }
  return { content: file.content || '', gistId: data.id };
}

export class SyncManager {
  private pushDebounceTimer: NodeJS.Timeout | null = null;

  constructor(private readonly store: AppStore) {}

  getSyncConfig(override?: SyncConfig): SyncConfig {
    return {
      ...DEFAULT_SYNC_CONFIG,
      ...(this.store.getSettings().sync ?? {}),
      ...(override ?? {}),
    };
  }

  async testConnection(cfg: SyncConfig): Promise<SyncOperationResult> {
    try {
      if (cfg.backend === 'webdav') {
        const { fileUrl, headers } = buildWebDavTarget(cfg);
        const parentUrl = fileUrl.slice(0, fileUrl.lastIndexOf('/') + 1);
        const resp = await fetch(parentUrl, {
          method: 'PROPFIND',
          headers: { ...headers, Depth: '0' },
        });
        if (resp.status === 207 || resp.ok || resp.status === 404) {
          return { ok: true, message: 'WebDAV 同步通道连接正常' };
        }
        return { ok: false, message: `WebDAV 鉴权或连接失败 (HTTP ${resp.status})` };
      }
      if (cfg.backend === 'gist') {
        const token = (cfg.githubToken || '').trim();
        if (!token) return { ok: false, message: '请填写 GitHub Token（需勾选 gist 权限）' };
        const foundId = await findExistingGistId(token);
        return {
          ok: true,
          gistId: foundId || undefined,
          message: foundId
            ? `GitHub Gist 连接成功，已自动发现云端同步存档 (${foundId.slice(0, 8)}...)`
            : 'GitHub Gist 连接成功（首次上传将自动创建私密 Gist）',
        };
      }
      return { ok: false, message: '请先选择云同步方式（WebDAV 或 GitHub 私有 Gist）' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async push(override?: SyncConfig): Promise<SyncOperationResult> {
    const cfg = this.getSyncConfig(override);
    if (cfg.backend === 'none') {
      return { ok: false, message: '尚未启用云同步方式' };
    }

    try {
      const snapshot = buildSyncPayload(this.store, cfg.includeProgress !== false);
      const envelope = encryptSyncPayload(snapshot, cfg.passphrase);
      const body = JSON.stringify(envelope, null, 2);

      let gistId = cfg.gistId;
      if (cfg.backend === 'webdav') {
        await webdavPush(cfg, body);
      } else if (cfg.backend === 'gist') {
        gistId = await gistPush(cfg, body);
      }

      const now = Date.now();
      const msg = `已加密上传 ${snapshot.sources.length} 个云盘/媒体账户（含所选目录）、完整偏好配置文件与 ${Object.keys(snapshot.progress ?? {}).length} 条观看进度`;
      await this.store.saveSettings({
        sync: {
          ...cfg,
          gistId,
          lastSyncedAt: now,
          lastSyncDirection: 'push',
          lastSyncMessage: msg,
        },
      });

      return {
        ok: true,
        message: msg,
        sourcesCount: snapshot.sources.length,
        progressCount: Object.keys(snapshot.progress ?? {}).length,
        updatedAt: now,
        gistId,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async pull(override?: SyncConfig): Promise<SyncOperationResult> {
    const cfg = this.getSyncConfig(override);
    if (cfg.backend === 'none') {
      return { ok: false, message: '尚未启用云同步方式' };
    }

    try {
      let rawText = '';
      let gistId = cfg.gistId;

      if (cfg.backend === 'webdav') {
        rawText = await webdavPull(cfg);
      } else if (cfg.backend === 'gist') {
        const res = await gistPull(cfg);
        rawText = res.content;
        gistId = res.gistId;
      }

      const snapshot = decryptSyncPayload<SyncSnapshotPayload>(rawText, cfg.passphrase);
      const result = await this.applySnapshot(snapshot, { ...cfg, gistId });
      return { ...result, gistId };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async exportToFile(filePath: string, passphrase: string): Promise<SyncOperationResult> {
    try {
      const snapshot = buildSyncPayload(this.store, true);
      const envelope = encryptSyncPayload(snapshot, passphrase);
      await fs.writeFile(filePath, JSON.stringify(envelope, null, 2), 'utf8');
      return {
        ok: true,
        message: `已导出加密同步文件（含 ${snapshot.sources.length} 个账户与 ${Object.keys(snapshot.progress ?? {}).length} 条进度）`,
        sourcesCount: snapshot.sources.length,
        progressCount: Object.keys(snapshot.progress ?? {}).length,
        updatedAt: Date.now(),
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async importFromFile(filePath: string, passphrase: string): Promise<SyncOperationResult> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const snapshot = decryptSyncPayload<SyncSnapshotPayload>(raw, passphrase);
      return await this.applySnapshot(snapshot);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  private async applySnapshot(
    snapshot: SyncSnapshotPayload,
    updatedSyncCfg?: SyncConfig,
  ): Promise<SyncOperationResult> {
    const merged = mergeSnapshotIntoState(
      {
        sources: this.store.listSources(),
        progress: this.store.getAllProgress(),
        settings: this.store.getSettings(),
      },
      snapshot,
    );

    for (const s of merged.sources) {
      await this.store.upsertSource(s);
    }
    for (const prog of Object.values(merged.progress)) {
      await this.store.setProgress(prog);
    }

    const now = Date.now();
    const msg = `同步恢复成功：已导入 ${merged.importedSources} 个账户及挂载目录、同步应用配置文件，并合并 ${merged.mergedProgress} 条观看进度`;
    const nextSync: SyncConfig | undefined = updatedSyncCfg
      ? {
          ...updatedSyncCfg,
          lastSyncedAt: now,
          lastSyncDirection: 'pull',
          lastSyncMessage: msg,
        }
      : merged.settings.sync;

    await this.store.saveSettings({
      ...merged.settings,
      sync: nextSync,
    });

    return {
      ok: true,
      message: msg,
      sourcesCount: merged.importedSources,
      progressCount: merged.mergedProgress,
      updatedAt: now,
    };
  }

  /**
   * Debounced background push when user modifies sources or settings.
   */
  scheduleAutoPush(): void {
    const cfg = this.getSyncConfig();
    if (cfg.backend === 'none' || !cfg.autoPushOnChange || !cfg.passphrase.trim()) return;
    if (this.pushDebounceTimer) clearTimeout(this.pushDebounceTimer);
    this.pushDebounceTimer = setTimeout(() => {
      this.push().catch(() => {});
    }, 3000);
  }

  /**
   * Silent pull on startup so new changes from other devices appear automatically.
   */
  async autoSyncOnStartup(): Promise<void> {
    const cfg = this.getSyncConfig();
    if (cfg.backend === 'none' || !cfg.autoSyncOnStartup || !cfg.passphrase.trim()) return;
    await this.pull().catch(() => {});
  }
}

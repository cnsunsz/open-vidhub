import fs from 'node:fs/promises';
import path from 'node:path';
import type { LocalSourceConfig, MediaSource, RemoteEntry } from '../../shared/types';
import type { MediaProvider, ResolvedStream } from './types';

export class LocalProvider implements MediaProvider {
  async testConnection(config: unknown): Promise<{ ok: boolean; message: string }> {
    const cfg = config as LocalSourceConfig;
    if (!cfg?.rootPath) {
      return { ok: false, message: '请选择有效的本地文件夹路径' };
    }
    try {
      const stat = await fs.stat(cfg.rootPath);
      if (!stat.isDirectory()) {
        return { ok: false, message: '所选路径不是文件夹' };
      }
      return { ok: true, message: '本地文件夹可访问' };
    } catch (err) {
      return {
        ok: false,
        message: `无法访问该目录：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async listDirectory(source: MediaSource, folderIdOrPath?: string): Promise<RemoteEntry[]> {
    const cfg = source.config as LocalSourceConfig;
    const targetDir = folderIdOrPath || cfg.rootPath;
    const dirents = await fs.readdir(targetDir, { withFileTypes: true });
    const entries: RemoteEntry[] = [];

    for (const d of dirents) {
      if (d.name.startsWith('.')) continue;
      const fullPath = path.join(targetDir, d.name);
      try {
        const stat = await fs.stat(fullPath);
        entries.push({
          id: fullPath,
          name: d.name,
          path: fullPath,
          isDirectory: stat.isDirectory(),
          size: stat.isDirectory() ? 0 : stat.size,
          modifiedAt: stat.mtimeMs,
        });
      } catch {
        // skip unreadable entries
      }
    }

    return entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }

  async resolveStream(_source: MediaSource, remoteId: string, remotePath: string): Promise<ResolvedStream> {
    return {
      kind: 'local',
      filePath: remotePath || remoteId,
    };
  }

  async readTextFile(_source: MediaSource, remoteId: string, remotePath: string): Promise<string | null> {
    try {
      return await fs.readFile(remotePath || remoteId, 'utf8');
    } catch {
      return null;
    }
  }
}

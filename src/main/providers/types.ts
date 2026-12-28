import type { MediaSource, RemoteEntry } from '../../shared/types';

export interface ResolvedStream {
  kind: 'remote' | 'local';
  url?: string;
  filePath?: string;
  headers?: Record<string, string>;
  mimeType?: string;
}

export interface MediaProviderContext {
  onSourceConfigUpdated?: (source: MediaSource) => Promise<void>;
}

export interface MediaProvider {
  testConnection(config: unknown): Promise<{ ok: boolean; message: string; serverName?: string }>;
  listDirectory(source: MediaSource, folderIdOrPath?: string, ctx?: MediaProviderContext): Promise<RemoteEntry[]>;
  resolveStream(source: MediaSource, remoteId: string, remotePath: string, ctx?: MediaProviderContext): Promise<ResolvedStream>;
  readTextFile?(source: MediaSource, remoteId: string, remotePath: string, ctx?: MediaProviderContext): Promise<string | null>;
  getImageProxyHeaders?(source: MediaSource): Record<string, string>;
  reportProgress?(
    source: MediaSource,
    remoteId: string,
    positionSec: number,
    durationSec: number,
    completed: boolean,
  ): Promise<void>;
}

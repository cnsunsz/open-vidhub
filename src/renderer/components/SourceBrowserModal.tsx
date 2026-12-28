import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Film, Folder, Loader2, RefreshCw, X } from 'lucide-react';
import type {
  EmbySourceConfig,
  GuangyaSourceConfig,
  LocalSourceConfig,
  MediaSource,
  Pan123SourceConfig,
  RemoteEntry,
  SourceConfig,
  WebDavSourceConfig,
} from '../../shared/types';
import { formatBytes, isVideoFile } from '../../shared/video-utils';

export interface SourceBrowserModalProps {
  source: MediaSource;
  onClose: () => void;
  onScanFolder: (sourceId: string, folderIdOrPath?: string) => void;
  onDefaultFolderChanged?: () => void;
}

export const SourceBrowserModal: React.FC<SourceBrowserModalProps> = ({
  source,
  onClose,
  onScanFolder,
  onDefaultFolderChanged,
}) => {
  const initialRootId =
    source.type === 'guangya' ? '' : source.type === 'pan123' ? '0' : source.type === 'webdav' ? '/' : undefined;
  const [stack, setStack] = useState<Array<{ id?: string; label: string }>>([
    { id: initialRootId, label: source.name },
  ]);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = stack[stack.length - 1];

  const loadFolder = async (folderId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await window.vidhub.browseSource(source.id, folderId);
      setEntries(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFolder(current.id);
  }, [source.id, current.id]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="flex h-[75vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121622] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={() => setStack((s) => s.slice(0, -1))}
                className="rounded-lg bg-white/10 p-1.5 text-zinc-200 hover:bg-white/20 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-white">目录浏览 · {current.label}</h2>
              <p className="truncate text-xs text-zinc-400">
                {stack.map((s) => s.label).join(' / ')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const label = stack.length === 1 ? '根目录' : '/' + stack.slice(1).map((s) => s.label).join('/');
                let nextConfig: SourceConfig = source.config;
                if (source.type === 'guangya') {
                  nextConfig = {
                    ...(source.config as GuangyaSourceConfig),
                    rootFolderId: current.id || '',
                    rootFolderName: label,
                    useAllVideosMode: !current.id,
                  };
                } else if (source.type === 'pan123') {
                  nextConfig = {
                    ...(source.config as Pan123SourceConfig),
                    rootFolderId: current.id || '0',
                    rootFolderName: label,
                  };
                } else if (source.type === 'webdav') {
                  nextConfig = {
                    ...(source.config as WebDavSourceConfig),
                    basePath: current.id || '/',
                  };
                } else if (source.type === 'emby') {
                  nextConfig = {
                    ...(source.config as EmbySourceConfig),
                    rootLibraryId: current.id || undefined,
                    rootLibraryName: label,
                  };
                } else if (source.type === 'local' && current.id) {
                  nextConfig = {
                    ...(source.config as LocalSourceConfig),
                    rootPath: current.id,
                  };
                }
                await window.vidhub.updateSource(source.id, { config: nextConfig });
                onDefaultFolderChanged?.();
                onScanFolder(source.id, current.id);
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600/90 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer"
              title="将当前目录保存为该源的默认挂载目录（并同步到其他设备）"
            >
              <Check className="h-3.5 w-3.5" />
              设为挂载目录并扫描
            </button>
            <button
              type="button"
              onClick={() => {
                onScanFolder(source.id, current.id);
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              仅扫描当前目录
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex h-full items-center justify-center text-zinc-400 gap-2 text-sm">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              正在加载目录...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
              {error}
            </div>
          ) : entries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              该目录下暂无文件
            </div>
          ) : (
            <div className="divide-y divide-white/5">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  onClick={() => {
                    if (entry.isDirectory) {
                      setStack((s) => [...s, { id: entry.id, label: entry.name }]);
                    }
                  }}
                  className={`flex items-center justify-between px-3 py-2.5 rounded-lg ${
                    entry.isDirectory
                      ? 'cursor-pointer hover:bg-white/10 text-zinc-100'
                      : 'text-zinc-300 hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {entry.isDirectory ? (
                      <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Film
                        className={`h-4 w-4 shrink-0 ${
                          isVideoFile(entry.name) ? 'text-indigo-400' : 'text-zinc-500'
                        }`}
                      />
                    )}
                    <span className="truncate text-sm">{entry.name}</span>
                  </div>
                  <span className="ml-4 shrink-0 text-xs text-zinc-500">
                    {entry.isDirectory ? '文件夹' : formatBytes(entry.size)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

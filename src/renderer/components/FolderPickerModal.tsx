import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Film, Folder, Loader2, X } from 'lucide-react';
import type { RemoteEntry, SourceConfig, SourceType } from '../../shared/types';
import { isVideoFile } from '../../shared/video-utils';

export interface FolderPickerResult {
  id: string;
  label: string;
}

export interface FolderPickerModalProps {
  sourceType: SourceType;
  config: SourceConfig;
  title?: string;
  onSelect: (result: FolderPickerResult) => void;
  onClose: () => void;
}

function getRootIdForType(type: SourceType): string {
  if (type === 'pan123') return '0';
  if (type === 'webdav') return '/';
  return '';
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  sourceType,
  config,
  title,
  onSelect,
  onClose,
}) => {
  const rootId = getRootIdForType(sourceType);
  const rootLabel = sourceType === 'emby' ? '全部媒体库' : '根目录';

  const [stack, setStack] = useState<Array<{ id: string; label: string }>>([
    { id: rootId, label: rootLabel },
  ]);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = stack[stack.length - 1];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    window.vidhub
      .browsePreview({
        type: sourceType,
        config,
        folderIdOrPath: current.id || undefined,
      })
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceType, config, current.id]);

  const folders = entries.filter((e) => e.isDirectory);
  const videoCount = entries.filter((e) => !e.isDirectory && isVideoFile(e.name)).length;
  const fullPathLabel =
    stack.length === 1
      ? rootLabel
      : '/' + stack.slice(1).map((s) => s.label).join('/');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="flex h-[70vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121622] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={() => setStack((s) => s.slice(0, -1))}
                className="rounded-lg bg-white/10 p-1.5 text-zinc-200 hover:bg-white/20 cursor-pointer"
                title="返回上一级"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-white">
                {title || '选择要挂载的文件夹'}
              </h3>
              <p className="truncate text-xs text-zinc-400">{fullPathLabel}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              正在读取云端目录...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              {error}
            </div>
          ) : (
            <div className="space-y-1">
              {folders.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-400">
                  当前目录下没有子文件夹
                  {videoCount > 0 ? `（包含 ${videoCount} 个视频文件，可直接点下方确认挂载此目录）` : ''}
                </div>
              ) : (
                folders.map((dir) => (
                  <div
                    key={dir.id}
                    className="flex items-center justify-between rounded-xl px-3 py-2.5 hover:bg-white/10 group"
                  >
                    <button
                      type="button"
                      onClick={() => setStack((s) => [...s, { id: dir.id, label: dir.name }])}
                      className="flex flex-1 items-center gap-3 text-left min-w-0 cursor-pointer"
                    >
                      <Folder className="h-4 w-4 shrink-0 text-amber-400" />
                      <span className="truncate text-sm text-zinc-100">{dir.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSelect({
                          id: dir.id,
                          label:
                            stack.length === 1
                              ? `/${dir.name}`
                              : `${fullPathLabel}/${dir.name}`,
                        })
                      }
                      className="ml-2 shrink-0 rounded-lg bg-indigo-600/20 border border-indigo-400/30 px-2.5 py-1 text-xs text-indigo-200 opacity-85 hover:bg-indigo-600 hover:text-white cursor-pointer"
                    >
                      选择此目录
                    </button>
                  </div>
                ))
              )}

              {videoCount > 0 && folders.length > 0 && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-white/[0.03] px-3 py-2 text-xs text-zinc-400">
                  <Film className="h-3.5 w-3.5 text-indigo-400" />
                  当前目录直接包含 {videoCount} 个视频文件
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 bg-black/25 px-5 py-3.5">
          <span className="truncate text-xs text-zinc-400 max-w-sm">
            当前路径：<strong className="text-zinc-200">{fullPathLabel}</strong>
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => onSelect({ id: current.id, label: fullPathLabel })}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              挂载当前目录
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

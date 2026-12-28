import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type { MediaItem, MetadataSearchCandidate, WatchProgress } from '../../shared/types';
import { formatBytes, formatDuration } from '../../shared/video-utils';

export interface MediaDetailModalProps {
  primaryItem: MediaItem;
  episodes: MediaItem[];
  progressMap: Record<string, WatchProgress>;
  onClose: () => void;
  onPlayBuiltin: (item: MediaItem) => void;
  onPlayMpv: (item: MediaItem) => void;
  onItemUpdated: (updated: MediaItem) => void;
}

export const MediaDetailModal: React.FC<MediaDetailModalProps> = ({
  primaryItem,
  episodes,
  progressMap,
  onClose,
  onPlayBuiltin,
  onPlayMpv,
  onItemUpdated,
}) => {
  const [scraping, setScraping] = useState(false);
  const [showMatch, setShowMatch] = useState(false);
  const [matchQuery, setMatchQuery] = useState(primaryItem.metadata.title);
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<MetadataSearchCandidate[]>([]);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyDirectLink = async (item: MediaItem) => {
    try {
      const res = await window.vidhub.getDirectLink(item.id);
      await navigator.clipboard.writeText(res.url);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const sortedEpisodes = [...episodes].sort((a, b) => {
    const sa = a.metadata.season ?? 1;
    const sb = b.metadata.season ?? 1;
    if (sa !== sb) return sa - sb;
    const ea = a.metadata.episode ?? 0;
    const eb = b.metadata.episode ?? 0;
    if (ea !== eb) return ea - eb;
    return a.fileName.localeCompare(b.fileName, 'zh-CN');
  });

  const { metadata } = primaryItem;

  const handleAutoScrape = async () => {
    setScraping(true);
    try {
      const updated = await window.vidhub.scrapeItem(primaryItem.id);
      onItemUpdated(updated);
    } finally {
      setScraping(false);
    }
  };

  const handleSearchMatch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!matchQuery.trim()) return;
    setSearching(true);
    try {
      const res = await window.vidhub.searchMetadata(matchQuery.trim(), metadata.mediaType);
      setCandidates(res);
    } finally {
      setSearching(false);
    }
  };

  const handleApplyCandidate = async (candidate: MetadataSearchCandidate) => {
    setApplyingId(`${candidate.provider}:${candidate.externalId}`);
    try {
      // Apply to primary item and all episodes in the same series group
      for (const ep of sortedEpisodes) {
        const updated = await window.vidhub.applyMetadataCandidate(ep.id, candidate);
        if (ep.id === primaryItem.id) {
          onItemUpdated(updated);
        }
      }
      setShowMatch(false);
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 backdrop-blur-md p-6">
      <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#10141f] shadow-2xl">
        {/* Backdrop hero */}
        <div className="relative h-64 w-full shrink-0 overflow-hidden bg-zinc-900">
          {metadata.backdropUrl || metadata.posterUrl ? (
            <img
              src={metadata.backdropUrl || metadata.posterUrl}
              alt={metadata.title}
              className="h-full w-full object-cover opacity-55 blur-[1px] scale-105"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-indigo-950 via-slate-900 to-black" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#10141f] via-[#10141f]/55 to-black/30" />

          <button
            type="button"
            onClick={onClose}
            className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 backdrop-blur-md cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="absolute bottom-5 left-7 right-7 flex items-end gap-6">
            <div className="h-44 w-28 shrink-0 overflow-hidden rounded-xl border border-white/20 bg-zinc-900 shadow-2xl">
              {metadata.posterUrl ? (
                <img src={metadata.posterUrl} alt={metadata.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Film className="h-8 w-8 text-zinc-600" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 pb-1">
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                {metadata.year && (
                  <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs text-zinc-200">{metadata.year}</span>
                )}
                {typeof metadata.rating === 'number' && metadata.rating > 0 && (
                  <span className="flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                    {metadata.rating.toFixed(1)}
                  </span>
                )}
                {metadata.resolution && (
                  <span className="rounded-md bg-indigo-500/25 px-2 py-0.5 text-xs font-medium text-indigo-200">
                    {metadata.resolution}
                  </span>
                )}
                {metadata.hdrTag && (
                  <span className="rounded-md bg-purple-500/30 px-2 py-0.5 text-xs font-medium text-purple-200">
                    {metadata.hdrTag}
                  </span>
                )}
                <span className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] uppercase text-zinc-400 border border-white/10">
                  海报源: {metadata.metadataSource}
                </span>
              </div>

              <h1 className="truncate text-2xl font-bold text-white">{metadata.title}</h1>
              {metadata.originalTitle && metadata.originalTitle !== metadata.title && (
                <p className="truncate text-xs text-zinc-400 mt-0.5">{metadata.originalTitle}</p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onPlayBuiltin(sortedEpisodes[0])}
                  className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 shadow-lg shadow-indigo-600/30 cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-white" />
                  立即播放
                </button>
                <button
                  type="button"
                  onClick={() => onPlayMpv(sortedEpisodes[0])}
                  className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  <ExternalLink className="h-4 w-4" />
                  mpv 直链播放
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyDirectLink(sortedEpisodes[0])}
                  className="flex items-center gap-1.5 rounded-xl bg-white/5 px-3.5 py-2.5 text-xs font-medium text-cyan-200 hover:bg-white/10 cursor-pointer"
                  title="复制 CDN 直链到剪贴板（可粘贴至 PotPlayer / IINA / mpv）"
                >
                  {copiedId === sortedEpisodes[0].id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedId === sortedEpisodes[0].id ? '已复制直链' : '复制直链'}
                </button>
                <button
                  type="button"
                  onClick={handleAutoScrape}
                  disabled={scraping}
                  className="flex items-center gap-1.5 rounded-xl bg-white/5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 hover:bg-white/10 cursor-pointer"
                >
                  {scraping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  重新刮削
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMatch((v) => !v);
                    if (!showMatch && candidates.length === 0) {
                      handleSearchMatch();
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-white/5 px-3.5 py-2.5 text-xs font-medium text-indigo-300 hover:bg-white/10 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  手动匹配海报
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-7 py-5 space-y-6">
          {/* Manual match panel */}
          {showMatch && (
            <div className="rounded-2xl border border-indigo-500/30 bg-indigo-950/20 p-4 space-y-3">
              <form onSubmit={handleSearchMatch} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
                  <input
                    value={matchQuery}
                    onChange={(e) => setMatchQuery(e.target.value)}
                    placeholder="输入中文或英文片名（同时搜索 TMDB / Bangumi / 豆瓣）"
                    className="w-full rounded-xl border border-white/15 bg-black/40 pl-9 pr-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
                >
                  {searching ? '搜索中...' : '搜索匹配'}
                </button>
              </form>

              {candidates.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {candidates.map((c) => {
                    const key = `${c.provider}:${c.externalId}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleApplyCandidate(c)}
                        disabled={applyingId === key}
                        className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/35 p-2.5 text-left hover:border-indigo-400/60 hover:bg-white/5 cursor-pointer"
                      >
                        <div className="h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                          {c.posterUrl && (
                            <img src={c.posterUrl} alt={c.title} className="h-full w-full object-cover" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">{c.title}</p>
                          <p className="text-xs text-zinc-400">
                            {c.year || '未知年份'} · {c.provider.toUpperCase()}
                            {c.rating ? ` · ★ ${c.rating}` : ''}
                          </p>
                          {c.overview && (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-500">{c.overview}</p>
                          )}
                        </div>
                        {applyingId === key ? (
                          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                        ) : (
                          <Check className="h-4 w-4 text-zinc-500" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                !searching && (
                  <p className="text-xs text-zinc-400">
                    暂无候选结果。提示：在「设置」中配置 TMDB Key 或启用 Bangumi/豆瓣国内源可获得更多匹配。
                  </p>
                )
              )}
            </div>
          )}

          {/* Overview & Genres */}
          <div className="space-y-2.5">
            {metadata.genres && metadata.genres.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {metadata.genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-full bg-white/5 border border-white/10 px-2.5 py-0.5 text-xs text-zinc-300"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            <p className="text-sm leading-relaxed text-zinc-300">
              {metadata.overview || '暂无简介信息，点击上方「重新刮削」或「手动匹配海报」可从 TMDB / Bangumi / 豆瓣 获取完整剧情介绍。'}
            </p>
          </div>

          {/* Episodes / Files list */}
          <div>
            <h3 className="mb-3 text-sm font-semibold text-zinc-200">
              {sortedEpisodes.length > 1 ? `剧集列表（共 ${sortedEpisodes.length} 集）` : '视频文件信息'}
            </h3>
            <div className="space-y-2">
              {sortedEpisodes.map((ep) => {
                const prog = progressMap[ep.id];
                const pct =
                  prog && prog.durationSec > 0
                    ? Math.min(100, Math.round((prog.positionSec / prog.durationSec) * 100))
                    : 0;
                const label =
                  ep.metadata.season !== undefined && ep.metadata.episode !== undefined
                    ? `S${String(ep.metadata.season).padStart(2, '0')}E${String(ep.metadata.episode).padStart(2, '0')}`
                    : '正片';
                return (
                  <div
                    key={ep.id}
                    className="group flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 hover:border-indigo-400/40 hover:bg-white/[0.06]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                          {label}
                        </span>
                        <span className="truncate text-sm font-medium text-zinc-100">
                          {ep.metadata.episodeTitle || ep.fileName}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-3 text-xs text-zinc-400">
                        <span className="truncate max-w-md">{ep.fileName}</span>
                        {ep.fileSize > 0 && <span>{formatBytes(ep.fileSize)}</span>}
                        {ep.metadata.runtimeSec && <span>{formatDuration(ep.metadata.runtimeSec)}</span>}
                        {pct > 0 && (
                          <span className="text-indigo-400">
                            {prog?.completed ? '已看完' : `已看 ${pct}%`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onPlayBuiltin(ep)}
                        className="flex items-center gap-1.5 rounded-lg bg-indigo-600/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-white" />
                        播放
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlayMpv(ep)}
                        className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/20 cursor-pointer"
                        title="使用 mpv 零代理直链播放"
                      >
                        mpv
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyDirectLink(ep)}
                        className="rounded-lg bg-white/5 p-1.5 text-zinc-300 hover:bg-white/15 hover:text-cyan-200 cursor-pointer"
                        title="复制直链"
                      >
                        {copiedId === ep.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

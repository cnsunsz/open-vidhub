import React from 'react';
import { Film, Play, Star, Tv } from 'lucide-react';
import type { MediaItem, SourceType, WatchProgress } from '../../shared/types';

const SOURCE_BADGES: Record<SourceType, { label: string; color: string }> = {
  guangya: { label: '光鸭', color: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
  pan123: { label: '123直链', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' },
  webdav: { label: '123/DAV', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  emby: { label: 'Emby', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  local: { label: '本地', color: 'bg-zinc-500/25 text-zinc-200 border-zinc-400/30' },
};

function getGradientForTitle(title: string): string {
  const palettes = [
    'from-indigo-900 via-slate-900 to-zinc-950',
    'from-emerald-900 via-teal-950 to-zinc-950',
    'from-rose-900 via-purple-950 to-zinc-950',
    'from-amber-900 via-orange-950 to-zinc-950',
    'from-sky-900 via-blue-950 to-zinc-950',
    'from-fuchsia-900 via-indigo-950 to-zinc-950',
  ];
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return palettes[hash % palettes.length];
}

export interface PosterCardProps {
  item: MediaItem;
  episodeCount?: number;
  progress?: WatchProgress;
  onClick: () => void;
  onQuickPlay?: (e: React.MouseEvent) => void;
}

export const PosterCard: React.FC<PosterCardProps> = ({
  item,
  episodeCount,
  progress,
  onClick,
  onQuickPlay,
}) => {
  const { metadata } = item;
  const sourceBadge = SOURCE_BADGES[item.sourceType];
  const progressPct =
    progress && progress.durationSec > 0
      ? Math.min(100, Math.max(0, Math.round((progress.positionSec / progress.durationSec) * 100)))
      : 0;

  return (
    <div
      onClick={onClick}
      className="group relative flex flex-col cursor-pointer select-none transition-transform duration-200 hover:-translate-y-1"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-zinc-900 border border-white/10 shadow-lg group-hover:border-indigo-400/50 group-hover:shadow-indigo-500/15 transition-all">
        {metadata.posterUrl ? (
          <img
            src={metadata.posterUrl}
            alt={metadata.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div
            className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${getGradientForTitle(metadata.title)} p-4 text-center`}
          >
            {metadata.mediaType === 'tv' ? (
              <Tv className="mb-3 h-9 w-9 text-white/40" />
            ) : (
              <Film className="mb-3 h-9 w-9 text-white/40" />
            )}
            <span className="line-clamp-3 text-sm font-semibold text-white/85">{metadata.title}</span>
          </div>
        )}

        {/* Top badges */}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          <span
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-md ${sourceBadge.color}`}
          >
            {sourceBadge.label}
          </span>
          {metadata.resolution && (
            <span className="rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md border border-white/15">
              {metadata.resolution}
            </span>
          )}
          {metadata.hdrTag && (
            <span className="rounded-md bg-purple-500/75 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md">
              {metadata.hdrTag}
            </span>
          )}
        </div>

        {/* Rating badge */}
        {typeof metadata.rating === 'number' && metadata.rating > 0 && (
          <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400 backdrop-blur-md border border-white/10">
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
            {metadata.rating.toFixed(1)}
          </div>
        )}

        {/* Episode count badge */}
        {episodeCount && episodeCount > 1 && (
          <div className="absolute right-2 bottom-2.5 rounded-md bg-indigo-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow">
            共 {episodeCount} 集
          </div>
        )}

        {/* Hover play overlay */}
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onQuickPlay) onQuickPlay(e);
              else onClick();
            }}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-500 text-white shadow-xl shadow-indigo-500/40 transition-transform hover:scale-110 cursor-pointer"
            title="立即播放"
          >
            <Play className="h-5 w-5 fill-white ml-0.5" />
          </button>
        </div>

        {/* Watch progress bar */}
        {progressPct > 0 && !progress?.completed && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
            <div className="h-full bg-indigo-500" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      <div className="mt-2 px-0.5">
        <p className="truncate text-sm font-medium text-zinc-100 group-hover:text-indigo-300 transition-colors">
          {metadata.title}
        </p>
        <div className="mt-0.5 flex items-center justify-between text-xs text-zinc-400">
          <span className="truncate">
            {metadata.year || (metadata.mediaType === 'tv' ? '剧集' : '电影')}
            {metadata.season !== undefined && metadata.episode !== undefined && (!episodeCount || episodeCount === 1)
              ? ` · S${String(metadata.season).padStart(2, '0')}E${String(metadata.episode).padStart(2, '0')}`
              : ''}
          </span>
          {metadata.metadataSource !== 'parsed' && (
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">
              {metadata.metadataSource}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

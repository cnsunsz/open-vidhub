import type { MediaType } from '../../shared/types';
import { getBaseNameWithoutExt } from '../../shared/video-utils';

export interface ParsedMediaName {
  title: string;
  year?: number;
  mediaType: MediaType;
  season?: number;
  episode?: number;
  resolution?: string;
  videoCodec?: string;
  hdrTag?: string;
}

const NOISE_PATTERNS: RegExp[] = [
  /\b(2160p|4k|uhd|1080p|1080i|720p|480p|576p)\b/gi,
  /\b(web-?dl|webrip|bluray|blu-?ray|bdrip|remux|hdtv|hdrip|dvdrip|cam|ts|tc)\b/gi,
  /\b(x264|x265|h\.?264|h\.?265|hevc|avc|av1|vp9|mpeg2|vc-?1|10bit|8bit)\b/gi,
  /\b(hdr10\+?|hdr|dv|dovi|dolby\.?vision|sdr|hlg)\b/gi,
  /\b(atmos|truehd|dts-?hd|dts|ddp5\.?1|dd5\.?1|eac3|ac3|aac|flac|opus|mp3|5\.1|7\.1|2\.0)\b/gi,
  /\b(proper|repack|extended|uncut|unrated|directors\.?cut|imax|nf|amzn|dsnp|atvp|hmax|baha|b-global)\b/gi,
  /\b(chs|cht|gb|big5|简繁|双语|国语|粤语|中字|特效字幕|内封|内嵌|无水印|高码率|杜比视界|杜比全景声)\b/gi,
];

export function parseMediaFilename(fileName: string, folderPath?: string): ParsedMediaName {
  const rawBase = getBaseNameWithoutExt(fileName);
  const fullHint = `${folderPath || ''} ${rawBase}`;

  // Detect resolution
  let resolution: string | undefined;
  if (/\b(2160p|4k|uhd)\b/i.test(fullHint)) resolution = '4K';
  else if (/\b1080[pi]\b/i.test(fullHint)) resolution = '1080P';
  else if (/\b720p\b/i.test(fullHint)) resolution = '720P';
  else if (/\b480p\b/i.test(fullHint)) resolution = '480P';

  // Detect video codec
  let videoCodec: string | undefined;
  if (/\b(hevc|x265|h\.?265)\b/i.test(fullHint)) videoCodec = 'HEVC';
  else if (/\bav1\b/i.test(fullHint)) videoCodec = 'AV1';
  else if (/\b(avc|x264|h\.?264)\b/i.test(fullHint)) videoCodec = 'H.264';
  else if (/\bvp9\b/i.test(fullHint)) videoCodec = 'VP9';

  // Detect HDR / Dolby Vision
  let hdrTag: string | undefined;
  if (/\b(dv|dovi|dolby\.?vision)\b|杜比视界/i.test(fullHint)) hdrTag = 'DV';
  else if (/\bhdr10\+/i.test(fullHint)) hdrTag = 'HDR10+';
  else if (/\bhdr10?\b/i.test(fullHint)) hdrTag = 'HDR';

  // Strip leading release/fansub group tags like [SubGroup] or 【字幕组】
  let working = rawBase
    .replace(/^(?:\[[^\]]+\]|【[^】]+】|\([^)]+\))\s*/g, '')
    .replace(/\[[^\]]+\]|【[^】]+】/g, ' ');

  let mediaType: MediaType = 'unknown';
  let season: number | undefined;
  let episode: number | undefined;

  // Pattern 1: S01E02 / S1E2 / s01.e02
  const seMatch = working.match(/\bS(\d{1,2})[.\s_-]*E(\d{1,3})\b/i);
  if (seMatch) {
    mediaType = 'tv';
    season = Number(seMatch[1]);
    episode = Number(seMatch[2]);
    working = working.slice(0, seMatch.index);
  }

  // Pattern 2: Chinese "第2季 第05集" or "第12集" / "第03话"
  if (mediaType === 'unknown') {
    const cnSeason = working.match(/第\s*(\d{1,2})\s*季/);
    const cnEp = working.match(/第\s*(\d{1,3})\s*[集话話]/);
    if (cnEp) {
      mediaType = 'tv';
      season = cnSeason ? Number(cnSeason[1]) : 1;
      episode = Number(cnEp[1]);
      const cutIdx = Math.min(
        cnSeason?.index ?? working.length,
        cnEp.index ?? working.length,
      );
      working = working.slice(0, cutIdx);
    }
  }

  // Pattern 3: EP05 / E05 / " - 01 " (common in anime)
  if (mediaType === 'unknown') {
    const epMatch = working.match(/(?:\bEP?|\s-\s)\s*(\d{1,3})(?:\b|v\d)/i);
    if (epMatch && epMatch.index && epMatch.index > 1) {
      const candidateNum = Number(epMatch[1]);
      if (candidateNum > 0 && candidateNum < 500) {
        mediaType = 'tv';
        season = 1;
        episode = candidateNum;
        working = working.slice(0, epMatch.index);
      }
    }
  }

  // Extract season from parent folder if still missing (e.g., "Season 2" or "S02")
  if (mediaType === 'tv' && (!season || season === 1) && folderPath) {
    const folderSeason = folderPath.match(/(?:Season|S|第)\s*(\d{1,2})\s*季?/i);
    if (folderSeason) {
      season = Number(folderSeason[1]);
    }
  }

  // Extract release year (1920 - 2035)
  let year: number | undefined;
  const yearMatches = [...working.matchAll(/(?:^|[.\s(_-])((?:19|20)\d{2})(?:$|[.\s)_-])/g)];
  if (yearMatches.length > 0) {
    const last = yearMatches[yearMatches.length - 1];
    const parsedYear = Number(last[1]);
    if (parsedYear >= 1920 && parsedYear <= 2035) {
      year = parsedYear;
      if (last.index !== undefined && last.index > 0) {
        working = working.slice(0, last.index);
      }
    }
  }

  // Strip remaining technical tags
  for (const re of NOISE_PATTERNS) {
    working = working.replace(re, ' ');
  }

  // Replace separators with spaces and clean up
  let title = working
    .replace(/[._]/g, ' ')
    .replace(/\s*-\s*$/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // If title became empty (e.g., filename was "01.mkv" inside "葬送的芙莉莲/Season 1"), use folder name
  if (!title || /^\d+$/.test(title)) {
    const folderTitle = extractTitleFromFolder(folderPath);
    if (folderTitle) title = folderTitle;
    else title = rawBase;
  }

  // If still unknown mediaType, default to movie
  if (mediaType === 'unknown') {
    mediaType = 'movie';
  }

  return {
    title,
    year,
    mediaType,
    season,
    episode,
    resolution,
    videoCodec,
    hdrTag,
  };
}

function extractTitleFromFolder(folderPath?: string): string {
  if (!folderPath) return '';
  const segments = folderPath.split(/[\\/]/).filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i].trim();
    if (/^(?:season\s*\d+|s\d{1,2}|第\d+季|movies?|tv|series|video|videos|电影|剧集|动漫|番剧)$/i.test(seg)) {
      continue;
    }
    const cleaned = seg
      .replace(/\(\d{4}\)/g, '')
      .replace(/[._]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned;
  }
  return '';
}

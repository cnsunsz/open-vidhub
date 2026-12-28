export const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v',
  '.ts', '.m2ts', '.mpg', '.mpeg', '.rmvb', '.iso', '.strm', '.3gp',
]);

export const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0) return '';
  return filename.slice(idx).toLowerCase();
}

export function isVideoFile(filename: string): boolean {
  return VIDEO_EXTENSIONS.has(getExtension(filename));
}

export function isSubtitleFile(filename: string): boolean {
  return SUBTITLE_EXTENSIONS.has(getExtension(filename));
}

export function isNfoFile(filename: string): boolean {
  return getExtension(filename) === '.nfo';
}

export function isPosterImageName(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (!IMAGE_EXTENSIONS.has(getExtension(lower))) return false;
  return (
    lower.startsWith('poster.') ||
    lower.startsWith('folder.') ||
    lower.startsWith('cover.') ||
    lower.endsWith('-poster.jpg') ||
    lower.endsWith('-poster.png') ||
    lower.endsWith('-poster.webp')
  );
}

export function isBackdropImageName(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (!IMAGE_EXTENSIONS.has(getExtension(lower))) return false;
  return (
    lower.startsWith('fanart.') ||
    lower.startsWith('backdrop.') ||
    lower.endsWith('-fanart.jpg') ||
    lower.endsWith('-backdrop.jpg')
  );
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 100 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function getBaseNameWithoutExt(filename: string): string {
  const lastSlash = Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? filename.slice(lastSlash + 1) : filename;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function convertSrtToVtt(srt: string): string {
  const normalized = srt.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}`;
}

export function convertAssToVtt(ass: string): string {
  const lines = ass.replace(/^\uFEFF/, '').split(/\r?\n/);
  const cues: string[] = ['WEBVTT\n'];
  for (const line of lines) {
    if (!line.startsWith('Dialogue:')) continue;
    const parts = line.slice(9).split(',');
    if (parts.length < 10) continue;
    const start = normalizeAssTime(parts[1].trim());
    const end = normalizeAssTime(parts[2].trim());
    const rawText = parts.slice(9).join(',');
    const cleanText = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .trim();
    if (start && end && cleanText) {
      cues.push(`${start} --> ${end}\n${cleanText}\n`);
    }
  }
  return cues.join('\n');
}

function normalizeAssTime(t: string): string | null {
  const match = t.match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!match) return null;
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  const ss = match[3];
  const ms = match[4].padEnd(3, '0').slice(0, 3);
  return `${hh}:${mm}:${ss}.${ms}`;
}

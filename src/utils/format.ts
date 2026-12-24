import type { MediaSource, ThemeMeta, Track } from '../types/models';

export const THEMES: ThemeMeta[] = [
  { id: 'dark', name: '经典深灰', orb: 'linear-gradient(135deg,#31384a 0%,#1f2430 56%,#06a7ff 57%,#2563eb 100%)' },
  { id: 'obsidian-glass', name: '冰曜液态玻璃', orb: 'radial-gradient(circle at 30% 26%,#e8faff 0%,#7dd3fc 28%,#0ea5e9 62%,#0c385c 100%)' },
  { id: 'teenage-deck', name: '工业随身听', orb: 'linear-gradient(135deg,#f3f1eb 0%,#e2ded4 48%,#262522 48% 51%,#ff5c28 51%,#e03c0d 100%)' },
  { id: 'vinyl-hi-fi', name: '黑胶胆机', orb: 'radial-gradient(circle at center,#1d1612 0 11%,#e8a848 11.5% 34%,#19130f 34.5% 38%,transparent 38.5%),repeating-radial-gradient(circle at center,#2f241c 0 1.2px,#15100c 1.2px 2.4px)' },
  { id: 'matcha-paper', name: '京都和纸茶室', orb: 'linear-gradient(135deg,#faf7ee 0%,#ece6d6 48%,#4f936e 49%,#2d6146 100%)' },
  { id: 'cyber-cassette', name: '暗夜磁带机', orb: 'linear-gradient(135deg,#00e5ff 0%,#6366f1 48%,#ec4899 100%)' },
  { id: 'crimson-nocturne', name: '绯红夜曲', orb: 'radial-gradient(circle at 32% 26%,#c73854 0%,#7a162d 52%,#2a0712 100%)' },
  { id: 'porcelain-mist', name: '晨雾白瓷', orb: 'linear-gradient(135deg,#fafdff 0%,#e3eef8 48%,#3b82c4 49%,#1b4d89 100%)' },
  { id: 'ink-stone', name: '松烟墨砚', orb: 'radial-gradient(circle at 65% 63%,#e04338 0 32%,#a82921 32.5% 37%,transparent 38%),linear-gradient(145deg,#2a2c30 0%,#0f1012 100%)' },
  { id: 'ebony-gold', name: '鎏金黑檀', orb: 'linear-gradient(135deg,#14161a 0 32%,#8f763e 42%,#f7e5ad 51%,#b39149 60%,#0c0e11 70% 100%)' },
];

export function getThemeMeta(id: string): ThemeMeta {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export function fmtCount(n: number): string {
  const v = n || 0;
  if (v >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '亿';
  if (v >= 1e4) return Math.round(v / 1e4) + '万';
  return String(v);
}

export function parseAge(text?: string): number {
  const m = String(text || '').match(
    /(\d+)\s*(秒钟?|分钟?|个小时?|小时?|天|周|个?星期|个月|月|年|seconds?|minutes?|hours?|days?|weeks?|months?|years?)/i
  );
  if (!m) return Number.POSITIVE_INFINITY;
  const n = parseInt(m[1], 10);
  const u = m[2];
  let f = Number.POSITIVE_INFINITY;
  if (/^(秒|sec)/i.test(u)) f = 1;
  else if (/^(分|min)/i.test(u)) f = 60;
  else if (/^(小?时|hour)/i.test(u)) f = 3600;
  else if (/^(天|day)/i.test(u)) f = 86400;
  else if (/^(周|星期|week)/i.test(u)) f = 604800;
  else if (/^(个月?|month)/i.test(u)) f = 2592000;
  else if (/^(年|year)/i.test(u)) f = 31536000;
  return n * f;
}

export function extractVideoId(raw: string): string | null {
  const trimmed = raw.trim();
  const m =
    trimmed.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/) ||
    trimmed.match(/^([\w-]{11})$/);
  return m ? m[1] : null;
}

export function ytThumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

export function trackIdentityKey(
  track?: Pick<Track, 'videoId' | 'page' | 'singleEpisode'> | null
): string {
  const vid = (track?.videoId || '').trim();
  if (!vid) return '';
  if (track?.singleEpisode) {
    return `${vid}#p${Math.max(1, Math.floor(track.page || 1))}`;
  }
  return vid;
}

export function resolveTrackSource(
  track?: Pick<Track, 'videoId' | 'source'> | null
): MediaSource {
  if (track?.source === 'bilibili') return 'bilibili';
  if (track?.source === 'local') return 'local';
  if (track?.source === 'podcast') return 'podcast';
  if (track?.source === 'youtube') return 'youtube';
  const vid = track?.videoId || '';
  if (vid.startsWith('local:')) return 'local';
  if (vid.startsWith('pod:')) return 'podcast';
  if (/^BV[0-9A-Za-z]{10}$/i.test(vid)) return 'bilibili';
  return 'youtube';
}

export function sourceDisplayName(src: MediaSource): string {
  switch (src) {
    case 'bilibili':
      return 'B站';
    case 'youtube':
      return 'YouTube';
    case 'podcast':
      return '播客';
    case 'local':
      return '本地';
  }
}

export function extractDirectMedia(
  raw: string
): { source: MediaSource; videoId: string; page?: number; rawUrl?: string } | null {
  const trimmed = raw.trim();
  const xyz = trimmed.match(/xiaoyuzhoufm\.com\/episode\/([0-9a-zA-Z]+)/i);
  if (xyz) {
    return {
      source: 'podcast',
      videoId: `pod:xyz:${xyz[1]}`,
      rawUrl: trimmed,
    };
  }
  const bv = trimmed.match(/(?:bilibili\.com\/video\/|\b)(BV[0-9A-Za-z]{10})\b/i);
  if (bv) {
    const pm = trimmed.match(/[?&]p=(\d+)/i);
    const pageNum = pm ? parseInt(pm[1], 10) : 1;
    return {
      source: 'bilibili',
      videoId: 'BV' + bv[1].slice(2),
      page: pageNum > 1 ? pageNum : undefined,
    };
  }
  const yt = extractVideoId(trimmed);
  if (yt) {
    return { source: 'youtube', videoId: yt };
  }
  return null;
}

export function trackThumbUrl(
  track: Pick<Track, 'videoId' | 'source' | 'thumb'>
): string {
  if (track.thumb) return track.thumb;
  const src = resolveTrackSource(track);
  if (src === 'youtube') return ytThumbUrl(track.videoId);
  return '';
}

export function trackExternalUrl(
  track: Pick<Track, 'videoId' | 'source' | 'feedUrl' | 'audioUrl'>,
  activeVideoId?: string,
  activePage?: number
): string {
  const src = resolveTrackSource(track);
  if (src === 'bilibili') {
    const vid = activeVideoId || track.videoId;
    const p = activePage && activePage > 1 ? `?p=${activePage}` : '';
    return `https://www.bilibili.com/video/${vid}${p}`;
  }
  if (src === 'local') {
    return '';
  }
  if (src === 'podcast') {
    return track.feedUrl || track.audioUrl || '';
  }
  return `https://www.youtube.com/watch?v=${track.videoId}`;
}

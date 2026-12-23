import { match as pinyinMatch, pinyin } from 'pinyin-pro';
import type { Track } from '../types/models';

export interface TrackSearchResult {
  track: Track;
  origIdx: number;
  score: number;
  titleHitIndices: number[];
}

interface IndexedField {
  raw: string;
  norm: string;
  compact: string;
  compactToOrig: number[];
  pinyinJoined: string;
  pinyinJoinedU: string;
  pinyinInitials: string;
  pinyinInitialsU: string;
  charPinyins: string[];
  charPinyinsU: string[];
}

interface IndexedTrack {
  track: Track;
  origIdx: number;
  title: IndexedField;
  channel: IndexedField;
}

const STRIP_RE = /[\s\p{P}\p{S}]+/gu;
const CJK_RE = /[\u3400-\u9fff]/;
const ASCII_LETTERS_RE = /^[a-z]+$/;

function buildCompactWithMap(norm: string): { compact: string; map: number[] } {
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (STRIP_RE.test(ch)) {
      STRIP_RE.lastIndex = 0;
      continue;
    }
    STRIP_RE.lastIndex = 0;
    compact += ch;
    map.push(i);
  }
  return { compact, map };
}

function indexField(raw: string): IndexedField {
  const safeRaw = raw || '';
  const norm = safeRaw.normalize('NFKC').toLowerCase();
  const { compact, map } = buildCompactWithMap(norm);
  const pyArr = pinyin(safeRaw, { toneType: 'none', type: 'array', v: true }).map((s) =>
    s.toLowerCase()
  );
  const pyArrU = pyArr.map((s) => s.replace(/v/g, 'u'));
  const pinyinJoined = pyArr.join('').replace(STRIP_RE, '');
  const pinyinJoinedU = pyArrU.join('').replace(STRIP_RE, '');
  const pinyinInitials = pyArr
    .map((s) => (s && /[a-z0-9]/.test(s[0]) ? s[0] : ''))
    .join('');
  const pinyinInitialsU = pinyinInitials.replace(/v/g, 'u');

  return {
    raw: safeRaw,
    norm,
    compact,
    compactToOrig: map,
    pinyinJoined,
    pinyinJoinedU,
    pinyinInitials,
    pinyinInitialsU,
    charPinyins: pyArr,
    charPinyinsU: pyArrU,
  };
}

function findSubsequence(haystack: string, needle: string): number[] | null {
  if (!needle || needle.length > haystack.length) return null;
  const indices: number[] = [];
  let hIdx = 0;
  for (let nIdx = 0; nIdx < needle.length; nIdx++) {
    const pos = haystack.indexOf(needle[nIdx], hIdx);
    if (pos < 0) return null;
    indices.push(pos);
    hIdx = pos + 1;
  }
  return indices;
}

function findTokenPinyinSpan(
  field: IndexedField,
  tokenPy: string,
  useUVariant: boolean
): number[] | null {
  if (!tokenPy) return null;
  const arr = useUVariant ? field.charPinyinsU : field.charPinyins;
  const joined = useUVariant ? field.pinyinJoinedU : field.pinyinJoined;
  const pos = joined.indexOf(tokenPy);
  if (pos < 0) return null;

  const end = pos + tokenPy.length;
  const hits: number[] = [];
  let cursor = 0;
  for (let i = 0; i < arr.length; i++) {
    const clean = (arr[i] || '').replace(STRIP_RE, '');
    const next = cursor + clean.length;
    if (clean.length > 0 && next > pos && cursor < end) {
      hits.push(i);
    }
    cursor = next;
    if (cursor >= end) break;
  }
  return hits;
}

function matchFieldToken(
  field: IndexedField,
  token: string
): { score: number; hits: number[] } | null {
  if (!field.raw) return null;
  const hits = new Set<number>();
  const compactToken = token.replace(STRIP_RE, '');

  const directPos = field.norm.indexOf(token);
  if (directPos >= 0) {
    for (let i = directPos; i < directPos + token.length; i++) hits.add(i);
    return { score: 95 + (directPos === 0 ? 4 : 0), hits: Array.from(hits) };
  }

  if (compactToken) {
    const compactPos = field.compact.indexOf(compactToken);
    if (compactPos >= 0) {
      for (let i = compactPos; i < compactPos + compactToken.length; i++) {
        hits.add(field.compactToOrig[i]);
      }
      return { score: 88 + (compactPos === 0 ? 3 : 0), hits: Array.from(hits) };
    }
  }

  const rawTokenForPy = compactToken || token;
  const hasCjk = CJK_RE.test(rawTokenForPy);
  const rawTokenU = rawTokenForPy.replace(/u/g, 'v');

  if (!hasCjk && /[a-z]/.test(rawTokenForPy)) {
    const m1 = pinyinMatch(field.raw, rawTokenForPy, { precision: 'start', v: true });
    const m2 =
      !m1 && rawTokenU !== rawTokenForPy
        ? pinyinMatch(field.raw, rawTokenU, { precision: 'start', v: true })
        : null;
    const matchedIndices = m1 || m2;
    if (matchedIndices && matchedIndices.length > 0) {
      matchedIndices.forEach((idx) => hits.add(idx));
      return { score: 82, hits: Array.from(hits) };
    }

    const tokenU = rawTokenForPy.replace(/v/g, 'u');
    if (
      field.pinyinJoined.includes(rawTokenForPy) ||
      field.pinyinJoinedU.includes(tokenU) ||
      field.pinyinInitials.includes(rawTokenForPy) ||
      field.pinyinInitialsU.includes(tokenU)
    ) {
      const span =
        findTokenPinyinSpan(field, rawTokenForPy, false) ||
        findTokenPinyinSpan(field, tokenU, true) ||
        [];
      span.forEach((idx) => hits.add(idx));
      return { score: 74, hits: Array.from(hits) };
    }
  }

  if (hasCjk) {
    const tokenPy = pinyin(rawTokenForPy, { toneType: 'none', type: 'array', v: true })
      .join('')
      .toLowerCase()
      .replace(STRIP_RE, '');
    const tokenPyU = tokenPy.replace(/v/g, 'u');
    if (
      tokenPy &&
      (field.pinyinJoined.includes(tokenPy) || field.pinyinJoinedU.includes(tokenPyU))
    ) {
      const span =
        findTokenPinyinSpan(field, tokenPy, false) ||
        findTokenPinyinSpan(field, tokenPyU, true) ||
        [];
      span.forEach((idx) => hits.add(idx));
      return { score: 68, hits: Array.from(hits) };
    }
  }

  if (compactToken && compactToken.length >= 2) {
    const sub = findSubsequence(field.compact, compactToken);
    if (sub && sub.length === compactToken.length) {
      const span = sub[sub.length - 1] - sub[0] + 1;
      const compactness = Math.max(0, Math.min(8, Math.round((compactToken.length / span) * 8)));
      sub.forEach((ci) => hits.add(field.compactToOrig[ci]));
      return { score: 52 + compactness, hits: Array.from(hits) };
    }
  }

  if (!hasCjk && ASCII_LETTERS_RE.test(rawTokenForPy) && rawTokenForPy.length >= 2) {
    const tokenU = rawTokenForPy.replace(/v/g, 'u');
    const initSub =
      findSubsequence(field.pinyinInitials, rawTokenForPy) ||
      findSubsequence(field.pinyinInitialsU, tokenU);
    if (initSub) {
      return { score: 48, hits: [] };
    }
  }

  return null;
}

const fieldCache = new WeakMap<Track, { title: string; channel: string; indexed: IndexedTrack }>();

function getIndexedTrack(track: Track, origIdx: number): IndexedTrack {
  const cached = fieldCache.get(track);
  const title = track.title || track.videoId || '';
  const channel = track.channel || '';
  if (cached && cached.title === title && cached.channel === channel) {
    return { ...cached.indexed, origIdx };
  }
  const indexed: IndexedTrack = {
    track,
    origIdx,
    title: indexField(title),
    channel: indexField(channel),
  };
  fieldCache.set(track, { title, channel, indexed });
  return indexed;
}

export function searchTracks(tracks: Track[], rawQuery: string): TrackSearchResult[] {
  const normQuery = (rawQuery || '').normalize('NFKC').toLowerCase().trim();
  if (!normQuery) {
    return tracks.map((track, origIdx) => ({ track, origIdx, score: 0, titleHitIndices: [] }));
  }

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return tracks.map((track, origIdx) => ({ track, origIdx, score: 0, titleHitIndices: [] }));
  }

  const results: TrackSearchResult[] = [];
  for (let i = 0; i < tracks.length; i++) {
    const item = getIndexedTrack(tracks[i], i);
    let totalScore = 0;
    let allMatched = true;
    const hitSet = new Set<number>();

    for (const token of tokens) {
      const tm = matchFieldToken(item.title, token);
      const cm = matchFieldToken(item.channel, token);
      if (!tm && !cm) {
        allMatched = false;
        break;
      }
      const best = Math.max(tm?.score || 0, cm ? cm.score - 4 : 0);
      totalScore += best;
      if (tm) {
        for (const idx of tm.hits) hitSet.add(idx);
      }
    }

    if (allMatched) {
      results.push({
        track: item.track,
        origIdx: item.origIdx,
        score: totalScore,
        titleHitIndices: Array.from(hitSet).sort((a, b) => a - b),
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.origIdx - b.origIdx);
  return results;
}

export function appendTrackHighlightedText(
  el: HTMLElement,
  text: string,
  hitIndices: number[]
): void {
  if (!hitIndices.length || !text) {
    el.textContent = text;
    return;
  }
  const hitSet = new Set(hitIndices);
  let buf = '';
  let inMark = hitSet.has(0);

  const flush = () => {
    if (!buf) return;
    if (inMark) {
      const m = document.createElement('mark');
      m.className = 'rp-ep-hl';
      m.textContent = buf;
      el.appendChild(m);
    } else {
      el.appendChild(document.createTextNode(buf));
    }
    buf = '';
  };

  for (let i = 0; i < text.length; i++) {
    const isHit = hitSet.has(i);
    if (isHit !== inMark) {
      flush();
      inMark = isHit;
    }
    buf += text[i];
  }
  flush();
}

export function computeNextQueueIndexAfterMove(
  qIndex: number,
  fromIdx: number,
  toIdx: number
): number {
  if (qIndex < 0 || fromIdx === toIdx) return qIndex;
  if (qIndex === fromIdx) return toIdx;
  if (fromIdx < toIdx && qIndex > fromIdx && qIndex <= toIdx) return qIndex - 1;
  if (toIdx < fromIdx && qIndex >= toIdx && qIndex < fromIdx) return qIndex + 1;
  return qIndex;
}

export function computeNextQueueIndexAfterRemove(
  qIndex: number,
  removeIdx: number,
  nextLen: number
): number {
  if (nextLen <= 0) return -1;
  if (qIndex < 0) return -1;
  if (removeIdx < qIndex) return qIndex - 1;
  if (removeIdx === qIndex) {
    return qIndex >= nextLen ? nextLen - 1 : qIndex;
  }
  return qIndex >= nextLen ? nextLen - 1 : qIndex;
}

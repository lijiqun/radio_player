import { match as pinyinMatch, pinyin } from 'pinyin-pro';
import type { Episode } from '../types/models';

export interface EpisodeSearchResult {
  ep: Episode;
  origIdx: number;
  score: number;
  hitIndices: number[];
}

interface IndexedEpisode {
  ep: Episode;
  origIdx: number;
  normTitle: string;
  compactTitle: string;
  compactToOrig: number[];
  pinyinJoined: string;
  pinyinJoinedU: string;
  pinyinInitials: string;
  pinyinInitialsU: string;
  charPinyins: string[];
  charPinyinsU: string[];
}

const STRIP_RE = /[\s\p{P}\p{S}]+/gu;
const CJK_RE = /[\u3400-\u9fff]/;
const EP_NUM_RE = /^(?:第\s*)?p?\s*(\d+)\s*(?:集|期|话|p)?$/i;
const ASCII_LETTERS_RE = /^[a-z]+$/;

let cachedSig = '';
let cachedIndex: IndexedEpisode[] = [];

function buildCompactWithMap(normTitle: string): { compact: string; map: number[] } {
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < normTitle.length; i++) {
    const ch = normTitle[i];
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

function buildIndex(episodes: Episode[]): IndexedEpisode[] {
  const sig = `${episodes.length}|${episodes[0]?.videoId || ''}|${episodes[0]?.page || 1}|${episodes[0]?.title || ''}|${episodes[episodes.length - 1]?.videoId || ''}|${episodes[episodes.length - 1]?.title || ''}`;
  if (sig === cachedSig && cachedIndex.length === episodes.length) {
    return cachedIndex;
  }

  cachedSig = sig;
  cachedIndex = episodes.map((ep, origIdx) => {
    const normTitle = (ep.title || '').normalize('NFKC').toLowerCase();
    const { compact, map } = buildCompactWithMap(normTitle);
    const pyArr = pinyin(ep.title || '', { toneType: 'none', type: 'array', v: true }).map((s) =>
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
      ep,
      origIdx,
      normTitle,
      compactTitle: compact,
      compactToOrig: map,
      pinyinJoined,
      pinyinJoinedU,
      pinyinInitials,
      pinyinInitialsU,
      charPinyins: pyArr,
      charPinyinsU: pyArrU,
    };
  });
  return cachedIndex;
}

function pushRange(set: Set<number>, start: number, len: number): void {
  for (let i = start; i < start + len; i++) {
    set.add(i);
  }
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
  item: IndexedEpisode,
  tokenPy: string,
  useUVariant: boolean
): number[] | null {
  if (!tokenPy) return null;
  const arr = useUVariant ? item.charPinyinsU : item.charPinyins;
  const joined = useUVariant ? item.pinyinJoinedU : item.pinyinJoined;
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

function matchSingleToken(
  item: IndexedEpisode,
  token: string
): { score: number; hits: number[] } | null {
  const hits = new Set<number>();
  let bestScore = 0;
  const compactToken = token.replace(STRIP_RE, '');

  // 1. 集号匹配（如 12 / p12 / 第12集）
  const epNumMatch = token.match(EP_NUM_RE);
  if (epNumMatch) {
    const numStr = epNumMatch[1];
    const epIdxStr = String(item.ep.index);
    const numVal = Number(numStr);
    if (item.ep.index === numVal) {
      bestScore = Math.max(bestScore, 100);
    } else if (epIdxStr.startsWith(numStr) || epIdxStr.includes(numStr)) {
      bestScore = Math.max(bestScore, 88);
    }
  }

  // 2. 原文关键字匹配（含去标点/空格紧凑匹配）
  const directPos = item.normTitle.indexOf(token);
  if (directPos >= 0) {
    const bonus = directPos === 0 ? 4 : 0;
    bestScore = Math.max(bestScore, 95 + bonus);
    pushRange(hits, directPos, token.length);
    return { score: bestScore, hits: Array.from(hits) };
  }

  if (compactToken) {
    const compactPos = item.compactTitle.indexOf(compactToken);
    if (compactPos >= 0) {
      const bonus = compactPos === 0 ? 3 : 0;
      bestScore = Math.max(bestScore, 88 + bonus);
      for (let i = compactPos; i < compactPos + compactToken.length; i++) {
        hits.add(item.compactToOrig[i]);
      }
      return { score: bestScore, hits: Array.from(hits) };
    }
  }

  const rawTokenForPy = compactToken || token;
  const hasCjk = CJK_RE.test(rawTokenForPy);
  const rawTokenU = rawTokenForPy.replace(/u/g, 'v');

  // 3. 拼音全拼 / 首字母 / 混合简拼匹配（兼容 v/u）
  if (!hasCjk && /[a-z]/.test(rawTokenForPy)) {
    const titleRaw = item.ep.title || '';
    const m1 = pinyinMatch(titleRaw, rawTokenForPy, { precision: 'start', v: true });
    const m2 =
      !m1 && rawTokenU !== rawTokenForPy
        ? pinyinMatch(titleRaw, rawTokenU, { precision: 'start', v: true })
        : null;
    const matchedIndices = m1 || m2;
    if (matchedIndices && matchedIndices.length > 0) {
      bestScore = Math.max(bestScore, 82);
      matchedIndices.forEach((idx) => hits.add(idx));
      return { score: bestScore, hits: Array.from(hits) };
    }

    const tokenU = rawTokenForPy.replace(/v/g, 'u');
    if (
      item.pinyinJoined.includes(rawTokenForPy) ||
      item.pinyinJoinedU.includes(tokenU) ||
      item.pinyinInitials.includes(rawTokenForPy) ||
      item.pinyinInitialsU.includes(tokenU)
    ) {
      const span =
        findTokenPinyinSpan(item, rawTokenForPy, false) ||
        findTokenPinyinSpan(item, tokenU, true) ||
        [];
      span.forEach((idx) => hits.add(idx));
      bestScore = Math.max(bestScore, 74);
      return { score: bestScore, hits: Array.from(hits) };
    }
  }

  // 4. 同音字 & 简繁自动关联匹配（如 青花词→青花瓷、周杰倫→周杰伦）
  if (hasCjk) {
    const tokenPy = pinyin(rawTokenForPy, { toneType: 'none', type: 'array', v: true })
      .join('')
      .toLowerCase()
      .replace(STRIP_RE, '');
    const tokenPyU = tokenPy.replace(/v/g, 'u');
    if (
      tokenPy &&
      (item.pinyinJoined.includes(tokenPy) || item.pinyinJoinedU.includes(tokenPyU))
    ) {
      const span =
        findTokenPinyinSpan(item, tokenPy, false) ||
        findTokenPinyinSpan(item, tokenPyU, true) ||
        [];
      span.forEach((idx) => hits.add(idx));
      bestScore = Math.max(bestScore, 68);
      return { score: bestScore, hits: Array.from(hits) };
    }
  }

  // 5a. 有序跳字子序列匹配（如 青瓷→青花瓷、周晴→周杰伦 - 晴天）
  if (compactToken && compactToken.length >= 2) {
    const sub = findSubsequence(item.compactTitle, compactToken);
    if (sub && sub.length === compactToken.length) {
      const span = sub[sub.length - 1] - sub[0] + 1;
      const compactness = Math.max(0, Math.min(8, Math.round((compactToken.length / span) * 8)));
      sub.forEach((ci) => hits.add(item.compactToOrig[ci]));
      bestScore = Math.max(bestScore, 52 + compactness);
      return { score: bestScore, hits: Array.from(hits) };
    }
  }

  // 5b. 拼音首字母跳字子序列（如 zqt→周杰伦 - 晴天）
  if (!hasCjk && ASCII_LETTERS_RE.test(rawTokenForPy) && rawTokenForPy.length >= 2) {
    const tokenU = rawTokenForPy.replace(/v/g, 'u');
    const initSub =
      findSubsequence(item.pinyinInitials, rawTokenForPy) ||
      findSubsequence(item.pinyinInitialsU, tokenU);
    if (initSub) {
      bestScore = Math.max(bestScore, 48);
      return { score: bestScore, hits: Array.from(hits) };
    }
  }

  // 5c. 无序中文字符集覆盖（如 天晴→晴天、香稻→稻香）
  if (hasCjk && compactToken.length >= 2) {
    const chars = Array.from(compactToken).filter((c) => CJK_RE.test(c));
    if (chars.length >= 2) {
      let allHit = true;
      const foundPositions: number[] = [];
      for (const ch of chars) {
        const pos = item.compactTitle.indexOf(ch);
        if (pos < 0) {
          allHit = false;
          break;
        }
        foundPositions.push(item.compactToOrig[pos]);
      }
      if (allHit) {
        foundPositions.forEach((idx) => hits.add(idx));
        bestScore = Math.max(bestScore, 45);
        return { score: bestScore, hits: Array.from(hits) };
      }
    }
  }

  if (bestScore > 0) {
    return { score: bestScore, hits: Array.from(hits) };
  }
  return null;
}

export function searchEpisodes(episodes: Episode[], rawQuery: string): EpisodeSearchResult[] {
  const normQuery = (rawQuery || '').normalize('NFKC').toLowerCase().trim();
  if (!normQuery) {
    return episodes.map((ep, origIdx) => ({ ep, origIdx, score: 0, hitIndices: [] }));
  }

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return episodes.map((ep, origIdx) => ({ ep, origIdx, score: 0, hitIndices: [] }));
  }

  const indexed = buildIndex(episodes);
  const results: EpisodeSearchResult[] = [];

  for (const item of indexed) {
    let totalScore = 0;
    let allMatched = true;
    const hitSet = new Set<number>();

    for (const token of tokens) {
      const m = matchSingleToken(item, token);
      if (!m) {
        allMatched = false;
        break;
      }
      totalScore += m.score;
      for (const idx of m.hits) hitSet.add(idx);
    }

    if (allMatched) {
      results.push({
        ep: item.ep,
        origIdx: item.origIdx,
        score: totalScore,
        hitIndices: Array.from(hitSet).sort((a, b) => a - b),
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.origIdx - b.origIdx);
  return results;
}

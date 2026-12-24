import type { Track } from '../types/models';

export interface LocalFolderGroup {
  key: string;
  dirPath: string;
  name: string;
  tracks: Track[];
}

export interface LocalLibraryPartition {
  folders: LocalFolderGroup[];
  looseTracks: Track[];
}

export function extractLocalDir(localPath?: string): string {
  const raw = (localPath || '').trim();
  if (!raw) return '';
  const lastSlash = Math.max(raw.lastIndexOf('\\'), raw.lastIndexOf('/'));
  if (lastSlash < 0) return '';
  if (lastSlash === 0) return raw.slice(0, 1);
  // 保留 Windows 盘符根路径如 "C:\"
  if (lastSlash === 2 && /^[a-zA-Z]:/.test(raw)) {
    return raw.slice(0, 3);
  }
  return raw.slice(0, lastSlash);
}

function normalizeDirKey(dirPath: string): string {
  if (!dirPath) return '__ungrouped__';
  return dirPath.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() || '\\';
}

function splitDirParts(dirPath: string): string[] {
  return dirPath
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .split('\\')
    .filter(Boolean);
}

function disambiguateFolderNames(order: LocalFolderGroup[]): void {
  // 若不同父目录存在同名叶文件夹，自动补上一级前缀消歧
  const nameCounts = new Map<string, number>();
  for (const g of order) {
    nameCounts.set(g.name, (nameCounts.get(g.name) || 0) + 1);
  }
  for (const g of order) {
    if ((nameCounts.get(g.name) || 0) > 1 && g.dirPath) {
      const parts = splitDirParts(g.dirPath);
      if (parts.length >= 2) {
        g.name = `${parts[parts.length - 2]} / ${parts[parts.length - 1]}`;
      }
    }
  }
}

function appendToFolderGroup(
  map: Map<string, LocalFolderGroup>,
  order: LocalFolderGroup[],
  dirPath: string,
  track: Track
): void {
  const key = normalizeDirKey(dirPath);
  let g = map.get(key);
  if (!g) {
    const parts = dirPath ? splitDirParts(dirPath) : [];
    const leaf = parts.length > 0 ? parts[parts.length - 1] : '未分组';
    g = { key, dirPath, name: leaf, tracks: [] };
    map.set(key, g);
    order.push(g);
  }
  g.tracks.push(track);
}

export function partitionLocalLibrary(library: Track[]): LocalLibraryPartition {
  const explicitDirKeys = new Set<string>();
  const legacyDirCounts = new Map<string, number>();

  for (const t of library) {
    if (typeof t.localFolder === 'string' && t.localFolder.length > 0) {
      explicitDirKeys.add(normalizeDirKey(t.localFolder));
    } else if (t.localFolder === undefined) {
      const dirPath = extractLocalDir(t.localPath);
      if (dirPath) {
        const key = normalizeDirKey(dirPath);
        legacyDirCounts.set(key, (legacyDirCounts.get(key) || 0) + 1);
      }
    }
  }

  const map = new Map<string, LocalFolderGroup>();
  const folders: LocalFolderGroup[] = [];
  const looseTracks: Track[] = [];

  for (const t of library) {
    if (typeof t.localFolder === 'string' && t.localFolder.length > 0) {
      appendToFolderGroup(map, folders, t.localFolder, t);
    } else if (t.localFolder === '') {
      looseTracks.push(t);
    } else {
      const dirPath = extractLocalDir(t.localPath);
      const key = dirPath ? normalizeDirKey(dirPath) : '';
      if (dirPath && (explicitDirKeys.has(key) || (legacyDirCounts.get(key) || 0) >= 2)) {
        appendToFolderGroup(map, folders, dirPath, t);
      } else {
        looseTracks.push(t);
      }
    }
  }

  disambiguateFolderNames(folders);
  return { folders, looseTracks };
}

export function groupLocalTracksByFolder(library: Track[]): LocalFolderGroup[] {
  const map = new Map<string, LocalFolderGroup>();
  const order: LocalFolderGroup[] = [];

  for (const t of library) {
    appendToFolderGroup(map, order, extractLocalDir(t.localPath), t);
  }

  disambiguateFolderNames(order);
  return order;
}

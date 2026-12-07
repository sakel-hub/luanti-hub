const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Reads an HTTP response body into a `Uint8Array` with a strict streaming byte cap (`maxBytes`),
 * aborting oversized chunked transfers even when `Content-Length` is omitted or spoofed.
 */
export async function readResponseBytesBounded(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  if (!response || maxBytes <= 0) return null;
  const contentLength = Number(response.headers?.get?.('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    return null;
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) return null;
    return new Uint8Array(ab);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }

  if (chunks.length === 1) {
    return chunks[0];
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Zero-recompression ZIP normalizer for the Luanti C++ Engine (`pkgmgr.lua` / `extract_zip` / `get_base_folder`).
 * - Verifies EOCD & Central Directory headers.
 * - Locates the true Luanti package root inside the archive (`game.conf`, `modpack.conf`, `modpack.txt`,
 *   `mod.conf`, `init.lua`, `texture_pack.conf`), unwrapping nested subdirectories automatically.
 * - Detects multi-mod repositories (modpacks) missing `modpack.conf` and synthesizes a valid `modpack.conf`.
 * - Detects texture packs missing `texture_pack.conf` and synthesizes a valid `texture_pack.conf`.
 * - Rebases all file paths cleanly under `<sanitizedPackageName>/` and strips `.git/`, `.github/`, `.gitlab/` CI clutter.
 * - Converts streaming data-descriptor Local File Headers (bit 3 `0x0008` used by GitHub/GitLab `git archive`)
 *   into explicit pre-sized Local File Headers for maximum compatibility with Luanti's `minizip` extractor.
 */
export function normalizeLuantiPackageZip(
  zipBytes: Uint8Array,
  packageName: string,
  packageType: string = 'mod'
): Uint8Array {
  if (!zipBytes || zipBytes.length < 22) return zipBytes;
  if (zipBytes[0] !== 0x50 || zipBytes[1] !== 0x4b) return zipBytes;

  const MAX_ZIP_ENTRIES = 32768;
  const MAX_TOTAL_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
  const MAX_NORMALIZED_OUT_BYTES = 40 * 1024 * 1024;

  const safePkgName = (packageName || 'mod')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '') || 'mod';
  const normalizedPkgType = (packageType || 'mod').trim().toLowerCase();

  let safetyViolationError: Error | null = null;
  try {
    const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

    // 1. Locate End of Central Directory (EOCD) signature 0x06054b50
    let eocdPos = -1;
    const minEocdPos = Math.max(0, zipBytes.length - 65557);
    for (let pos = zipBytes.length - 22; pos >= minEocdPos; pos--) {
      if (view.getUint32(pos, true) === 0x06054b50) {
        eocdPos = pos;
        break;
      }
    }
    if (eocdPos < 0) return zipBytes;

    const totalEntries = view.getUint16(eocdPos + 10, true);
    const cdSize = view.getUint32(eocdPos + 12, true);
    const cdOffset = view.getUint32(eocdPos + 16, true);

    if (totalEntries > MAX_ZIP_ENTRIES) {
      return zipBytes;
    }

    // Bail out on ZIP64 or invalid offsets
    if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdOffset + cdSize > eocdPos) {
      return zipBytes;
    }

    interface ParsedZipEntry {
      path: string;
      versionMadeBy: number;
      versionNeeded: number;
      flags: number;
      compressionMethod: number;
      dosTime: number;
      dosDate: number;
      crc32: number;
      compressedSize: number;
      uncompressedSize: number;
      externalAttrs: number;
      compressedData: Uint8Array;
    }

    const entries: ParsedZipEntry[] = [];
    const decoder = new TextDecoder();
    let ptr = cdOffset;
    let totalUncompressedBytes = 0;
    let droppedUnsafeTraversalEntry = false;

    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > eocdPos) return zipBytes;
      if (view.getUint32(ptr, true) !== 0x02014b50) return zipBytes;

      const versionMadeBy = view.getUint16(ptr + 4, true);
      const versionNeeded = view.getUint16(ptr + 6, true);
      const flags = view.getUint16(ptr + 8, true);
      const compressionMethod = view.getUint16(ptr + 10, true);
      const dosTime = view.getUint16(ptr + 12, true);
      const dosDate = view.getUint16(ptr + 14, true);
      const crc32 = view.getUint32(ptr + 16, true);
      const compressedSize = view.getUint32(ptr + 20, true);
      const uncompressedSize = view.getUint32(ptr + 24, true);
      const fileNameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const externalAttrs = view.getUint32(ptr + 38, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      if (compressionMethod !== 0 && compressionMethod !== 8) {
        return zipBytes;
      }

      const rawNameBytes = zipBytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
      const rawDecodedPath = decoder.decode(rawNameBytes).replace(/\\/g, '/');
      ptr += 46 + fileNameLen + extraLen + commentLen;

      // ZipSlip / null-byte / Windows drive path traversal defense: strip any entry containing `\0`, `..`, or `C:` segments
      const rawSegments = rawDecodedPath.split('/');
      if (
        rawDecodedPath.includes('\0') ||
        rawSegments.includes('..') ||
        /^[a-zA-Z]:/.test(rawSegments[0] || '')
      ) {
        droppedUnsafeTraversalEntry = true;
        continue;
      }

      const normalizedPath = rawDecodedPath
        .replace(/\/+/g, '/')
        .replace(/^(?:\.\/)+/, '')
        .replace(/^\/+/, '');
      if (!normalizedPath || normalizedPath.endsWith('/')) {
        continue;
      }
      const cleanSegments = normalizedPath.split('/').filter((seg) => seg && seg !== '.');
      if (cleanSegments.length === 0) {
        continue;
      }
      const safeRelativePath = cleanSegments.join('/');

      totalUncompressedBytes += uncompressedSize;
      if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        return zipBytes;
      }

      if (localHeaderOffset + 30 > cdOffset) return zipBytes;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return zipBytes;
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > cdOffset) return zipBytes;

      entries.push({
        path: safeRelativePath,
        versionMadeBy,
        versionNeeded,
        flags,
        compressionMethod,
        dosTime,
        dosDate,
        crc32,
        compressedSize,
        uncompressedSize,
        externalAttrs,
        compressedData: zipBytes.subarray(dataStart, dataEnd)
      });
    }

    if (entries.length === 0) {
      if (droppedUnsafeTraversalEntry) {
        safetyViolationError = new Error('Unsafe ZIP archive rejected: path traversal entries detected.');
        throw safetyViolationError;
      }
      return zipBytes;
    }

    // 2. Identify the Luanti package root directory prefix inside the ZIP
    const ROOT_MARKERS = new Set([
      'game.conf',
      'modpack.conf',
      'modpack.txt',
      'mod.conf',
      'init.lua',
      'texture_pack.conf'
    ]);

    const markerDirs: Array<{ dir: string; depth: number; file: string }> = [];
    for (const entry of entries) {
      const lastSlash = entry.path.lastIndexOf('/');
      const baseName = (lastSlash >= 0 ? entry.path.slice(lastSlash + 1) : entry.path).toLowerCase();
      const dirPrefix = lastSlash >= 0 ? entry.path.slice(0, lastSlash + 1) : '';
      if (ROOT_MARKERS.has(baseName)) {
        const depth = dirPrefix ? dirPrefix.split('/').filter(Boolean).length : 0;
        markerDirs.push({ dir: dirPrefix, depth, file: baseName });
      }
    }

    let basePrefix = '';
    let needsSynthesizedModpackConf = false;

    if (markerDirs.length > 0) {
      markerDirs.sort((a, b) => a.depth - b.depth);
      const minDepth = markerDirs[0].depth;
      const gameMarkerDirs = markerDirs.filter(m => m.file === 'game.conf');
      const targetGameDepth =
        gameMarkerDirs.length > 0
          ? (normalizedPkgType === 'game' ? gameMarkerDirs[0].depth : minDepth)
          : -1;
      const shallowestGameDirs =
        targetGameDepth >= 0
          ? Array.from(new Set(gameMarkerDirs.filter(m => m.depth === targetGameDepth).map(m => m.dir)))
          : [];

      if (shallowestGameDirs.length === 1 && (normalizedPkgType === 'game' || gameMarkerDirs[0].depth === minDepth)) {
        // Align with ContentDB `tree.py` (`detect_type`): `game.conf` takes precedence as a game root
        basePrefix = shallowestGameDirs[0];
      } else {
        const shallowestDirs = Array.from(new Set(markerDirs.filter(m => m.depth === minDepth).map(m => m.dir)));
        const firstParts = shallowestDirs[0].split('/').filter(Boolean);
        const isLegacyGameModsLayout =
          normalizedPkgType === 'game' &&
          gameMarkerDirs.length === 0 &&
          firstParts.length >= 2 &&
          firstParts[firstParts.length - 2].toLowerCase() === 'mods';

        if (isLegacyGameModsLayout) {
          // Legacy `game.conf`-less Git game with sub-mods under `<root>/mods/<submod>/init.lua`:
          // resolve `<root>/` above `mods/` rather than collapsing `mods/` into a modpack
          const gameRootPrefix = firstParts.length > 2 ? firstParts.slice(0, -2).join('/') + '/' : '';
          const allUnderSameGameMods = shallowestDirs.every(d =>
            d.toLowerCase().startsWith(`${gameRootPrefix.toLowerCase()}mods/`)
          );
          if (allUnderSameGameMods) {
            basePrefix = gameRootPrefix;
          } else if (shallowestDirs.length === 1) {
            basePrefix = shallowestDirs[0];
          }
        } else if (shallowestDirs.length === 1) {
          basePrefix = shallowestDirs[0];
        } else if (minDepth >= 1) {
          // Multiple sibling mod folders at the same depth (e.g. `repo-main/mod_a/init.lua`, `repo-main/mod_b/init.lua`) -> Modpack!
          const parentPrefix = firstParts.length > 1 ? firstParts.slice(0, -1).join('/') + '/' : '';
          const allShareParent = shallowestDirs.every(d => d.startsWith(parentPrefix));
          basePrefix = allShareParent ? parentPrefix : '';
          if (normalizedPkgType !== 'game' && normalizedPkgType !== 'txp') {
            needsSynthesizedModpackConf = true;
          }
        }
      }
    } else {
      // No standard marker file found (e.g. texture pack without texture_pack.conf): find common single top-level directory
      const topFolders = new Set<string>();
      let hasRootFiles = false;
      for (const entry of entries) {
        const slashIdx = entry.path.indexOf('/');
        if (slashIdx > 0) {
          topFolders.add(entry.path.slice(0, slashIdx + 1));
        } else {
          hasRootFiles = true;
        }
      }
      if (!hasRootFiles && topFolders.size === 1) {
        basePrefix = Array.from(topFolders)[0];
      }
    }

    // 3. Filter and rebase entries under `<safePkgName>/`
    const hasRootGameConf = entries.some(entry => {
      if (basePrefix && !entry.path.startsWith(basePrefix)) return false;
      const rel = (basePrefix ? entry.path.slice(basePrefix.length) : entry.path).replace(/^\/+/, '');
      return rel.toLowerCase() === 'game.conf';
    });
    const isResolvedGameRoot =
      normalizedPkgType === 'game' || (hasRootGameConf && normalizedPkgType !== 'modpack');

    const encoder = new TextEncoder();
    const rebasedEntries: Array<{
      newPathBytes: Uint8Array;
      versionMadeBy: number;
      versionNeeded: number;
      flags: number;
      compressionMethod: number;
      dosTime: number;
      dosDate: number;
      crc32: number;
      compressedSize: number;
      uncompressedSize: number;
      externalAttrs: number;
      compressedData: Uint8Array;
    }> = [];

    const existingRelativeFiles = new Set<string>();

    for (const entry of entries) {
      if (basePrefix && !entry.path.startsWith(basePrefix)) continue;
      const relPath = (basePrefix ? entry.path.slice(basePrefix.length) : entry.path).replace(/^\/+/, '');
      if (!relPath) continue;

      const lowerRel = relPath.toLowerCase();
      if (
        lowerRel === '.git' ||
        lowerRel.startsWith('.git/') ||
        lowerRel.startsWith('.github/') ||
        lowerRel.startsWith('.gitlab/') ||
        lowerRel === '.gitignore' ||
        lowerRel === '.gitattributes' ||
        lowerRel === '.gitmodules' ||
        lowerRel === '.luacheckrc'
      ) {
        continue;
      }

      // Luanti Engine `pkgmgr.get_folder_type` checks `modpack.conf` & `modpack.txt` BEFORE `game.conf`.
      // Strip any stray root-level modpack markers when `game.conf` defines a game root (nested `mods/<mp>/modpack.conf` is preserved).
      if (
        isResolvedGameRoot &&
        hasRootGameConf &&
        (lowerRel === 'modpack.conf' || lowerRel === 'modpack.txt')
      ) {
        continue;
      }

      existingRelativeFiles.add(lowerRel);
      const finalPath = `${safePkgName}/${relPath}`;
      rebasedEntries.push({
        newPathBytes: encoder.encode(finalPath),
        versionMadeBy: entry.versionMadeBy || 0x0314,
        versionNeeded: Math.min(entry.versionNeeded || 20, 20),
        // Clear bit 3 (0x0008 data descriptor) since sizes & CRC32 are written directly into the Local File Header
        flags: (entry.flags & ~0x0008) | 0x0800,
        compressionMethod: entry.compressionMethod,
        dosTime: entry.dosTime,
        dosDate: entry.dosDate,
        crc32: entry.crc32,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        externalAttrs: entry.externalAttrs || 0x81a40000,
        compressedData: entry.compressedData
      });
    }

    if (rebasedEntries.length === 0) return zipBytes;

    // 4. Synthesize missing Luanti engine marker files when required by `pkgmgr.get_base_folder`
    const addSynthesizedFile = (relFileName: string, contentText: string) => {
      const dataBytes = encoder.encode(contentText);
      const pathBytes = encoder.encode(`${safePkgName}/${relFileName}`);
      rebasedEntries.unshift({
        newPathBytes: pathBytes,
        versionMadeBy: 0x0314,
        versionNeeded: 20,
        flags: 0x0800,
        compressionMethod: 0, // Store
        dosTime: 0,
        dosDate: 0x5421,
        crc32: computeCrc32(dataBytes),
        compressedSize: dataBytes.length,
        uncompressedSize: dataBytes.length,
        externalAttrs: 0x81a40000, // -rw-r--r-- (0100644 << 16)
        compressedData: dataBytes
      });
    };

    if (
      (needsSynthesizedModpackConf || normalizedPkgType === 'modpack') &&
      normalizedPkgType !== 'game' &&
      normalizedPkgType !== 'txp' &&
      !existingRelativeFiles.has('game.conf') &&
      !existingRelativeFiles.has('texture_pack.conf') &&
      !existingRelativeFiles.has('modpack.conf') &&
      !existingRelativeFiles.has('modpack.txt') &&
      !existingRelativeFiles.has('init.lua')
    ) {
      addSynthesizedFile('modpack.conf', `name = ${safePkgName}\n`);
    } else if (
      normalizedPkgType === 'game' &&
      !existingRelativeFiles.has('game.conf') &&
      !existingRelativeFiles.has('init.lua') &&
      !existingRelativeFiles.has('modpack.conf') &&
      !existingRelativeFiles.has('modpack.txt') &&
      !existingRelativeFiles.has('texture_pack.conf')
    ) {
      const synthesizedGameTitle = safePkgName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      addSynthesizedFile('game.conf', `title = ${synthesizedGameTitle}\n`);
    } else if (
      normalizedPkgType === 'txp' &&
      !existingRelativeFiles.has('texture_pack.conf') &&
      !existingRelativeFiles.has('mod.conf') &&
      !existingRelativeFiles.has('init.lua') &&
      !existingRelativeFiles.has('game.conf')
    ) {
      addSynthesizedFile('texture_pack.conf', `name = ${safePkgName}\n`);
    } else if (
      existingRelativeFiles.has('init.lua') &&
      !existingRelativeFiles.has('mod.conf') &&
      !existingRelativeFiles.has('modpack.conf') &&
      !existingRelativeFiles.has('game.conf')
    ) {
      addSynthesizedFile('mod.conf', `name = ${safePkgName}\n`);
    }

    // Prepend explicit top-level `<safePkgName>/` directory entry (`drwxr-xr-x` / DOS directory bit 0x10)
    rebasedEntries.unshift({
      newPathBytes: encoder.encode(`${safePkgName}/`),
      versionMadeBy: 0x0314,
      versionNeeded: 20,
      flags: 0x0800,
      compressionMethod: 0,
      dosTime: 0,
      dosDate: 0x5421,
      crc32: 0,
      compressedSize: 0,
      uncompressedSize: 0,
      externalAttrs: 0x41ed0010,
      compressedData: new Uint8Array(0)
    });

    // 5. Calculate exact output buffer size and assemble normalized ZIP
    let localSectionSize = 0;
    let cdSectionSize = 0;
    for (const item of rebasedEntries) {
      localSectionSize += 30 + item.newPathBytes.length + item.compressedSize;
      cdSectionSize += 46 + item.newPathBytes.length;
    }

    const totalOutSize = localSectionSize + cdSectionSize + 22;
    if (totalOutSize > MAX_NORMALIZED_OUT_BYTES) {
      return zipBytes;
    }
    const outBuf = new Uint8Array(totalOutSize);
    const outView = new DataView(outBuf.buffer);

    let localOffset = 0;
    const localOffsets: number[] = [];

    for (const item of rebasedEntries) {
      localOffsets.push(localOffset);
      outView.setUint32(localOffset, 0x04034b50, true);
      outView.setUint16(localOffset + 4, item.versionNeeded, true);
      outView.setUint16(localOffset + 6, item.flags, true);
      outView.setUint16(localOffset + 8, item.compressionMethod, true);
      outView.setUint16(localOffset + 10, item.dosTime, true);
      outView.setUint16(localOffset + 12, item.dosDate, true);
      outView.setUint32(localOffset + 14, item.crc32, true);
      outView.setUint32(localOffset + 18, item.compressedSize, true);
      outView.setUint32(localOffset + 22, item.uncompressedSize, true);
      outView.setUint16(localOffset + 26, item.newPathBytes.length, true);
      outView.setUint16(localOffset + 28, 0, true); // extra field length = 0
      outBuf.set(item.newPathBytes, localOffset + 30);
      outBuf.set(item.compressedData, localOffset + 30 + item.newPathBytes.length);
      localOffset += 30 + item.newPathBytes.length + item.compressedSize;
    }

    let cdWritePos = localOffset;
    for (let i = 0; i < rebasedEntries.length; i++) {
      const item = rebasedEntries[i];
      outView.setUint32(cdWritePos, 0x02014b50, true);
      outView.setUint16(cdWritePos + 4, item.versionMadeBy, true);
      outView.setUint16(cdWritePos + 6, item.versionNeeded, true);
      outView.setUint16(cdWritePos + 8, item.flags, true);
      outView.setUint16(cdWritePos + 10, item.compressionMethod, true);
      outView.setUint16(cdWritePos + 12, item.dosTime, true);
      outView.setUint16(cdWritePos + 14, item.dosDate, true);
      outView.setUint32(cdWritePos + 16, item.crc32, true);
      outView.setUint32(cdWritePos + 20, item.compressedSize, true);
      outView.setUint32(cdWritePos + 24, item.uncompressedSize, true);
      outView.setUint16(cdWritePos + 28, item.newPathBytes.length, true);
      outView.setUint16(cdWritePos + 30, 0, true); // extra length
      outView.setUint16(cdWritePos + 32, 0, true); // comment length
      outView.setUint16(cdWritePos + 34, 0, true); // disk number
      outView.setUint16(cdWritePos + 36, 0, true); // internal attrs
      outView.setUint32(cdWritePos + 38, item.externalAttrs, true);
      outView.setUint32(cdWritePos + 42, localOffsets[i], true);
      outBuf.set(item.newPathBytes, cdWritePos + 46);
      cdWritePos += 46 + item.newPathBytes.length;
    }

    // Write End of Central Directory (EOCD)
    outView.setUint32(cdWritePos, 0x06054b50, true);
    outView.setUint16(cdWritePos + 4, 0, true);
    outView.setUint16(cdWritePos + 6, 0, true);
    outView.setUint16(cdWritePos + 8, rebasedEntries.length, true);
    outView.setUint16(cdWritePos + 10, rebasedEntries.length, true);
    outView.setUint32(cdWritePos + 12, cdSectionSize, true);
    outView.setUint32(cdWritePos + 16, localOffset, true);
    outView.setUint16(cdWritePos + 20, 0, true);

    return outBuf;
  } catch {
    if (safetyViolationError) {
      throw safetyViolationError;
    }
    return zipBytes;
  }
}

const sharedIsolateZipCache = new Map<string, { exp: number; bytes: Uint8Array; fileName: string }>();
const MAX_SHARED_ISOLATE_ZIP_ENTRIES = 8;
const MAX_SHARED_ISOLATE_ZIP_ITEM_BYTES = 4 * 1024 * 1024; // 4 MB per cached item

export function buildSharedZipCacheKey(author: string, name: string, releaseOrTag?: string): string {
  const encAuthor = encodeURIComponent((author || 'unknown').toLowerCase());
  const encName = encodeURIComponent((name || 'mod').toLowerCase());
  const encRef = encodeURIComponent((releaseOrTag || 'latest').trim().toLowerCase() || 'latest');
  return `https://cache.luantihub.internal/__pkg_zip_v4/${encAuthor}/${encName}/${encRef}`;
}

export function clearZipCacheByPrefix(prefix: string): void {
  for (const zk of Array.from(sharedIsolateZipCache.keys())) {
    if (zk.startsWith(prefix)) {
      sharedIsolateZipCache.delete(zk);
    }
  }
}

export function clearZipCacheIsolateState(): void {
  sharedIsolateZipCache.clear();
}

export async function getCachedNormalizedZip(
  cacheKey: string,
  request?: Request
): Promise<{ response: Response; byteLength: number; source: 'HIT-ISOLATE' | 'HIT-EDGE' } | null> {
  const memZip = sharedIsolateZipCache.get(cacheKey);
  if (memZip) {
    if (Date.now() <= memZip.exp) {
      return {
        byteLength: memZip.bytes.byteLength,
        source: 'HIT-ISOLATE',
        response: new Response(memZip.bytes as unknown as BodyInit, {
          status: 200,
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="${memZip.fileName}.zip"`,
            'Content-Length': String(memZip.bytes.byteLength),
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers': 'Content-Length, X-LuantiHub-Cache',
            'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
            'X-LuantiHub-Cache': 'HIT-ISOLATE'
          }
        })
      };
    }
    sharedIsolateZipCache.delete(cacheKey);
  }

  try {
    const cache = (globalThis as any).caches?.default;
    if (cache) {
      const isUnversionedLatestKey = cacheKey.endsWith('/latest');
      const isUpdateReq = Boolean(request?.url && /[?&]reason=update\b/i.test(request.url));
      const cachedZip =
        (await cache.match(new Request(cacheKey, { method: 'GET' }))) ||
        (request && isUnversionedLatestKey && !isUpdateReq ? await cache.match(request) : null);
      if (cachedZip && cachedZip.ok) {
        const cl = Number(cachedZip.headers.get('content-length') || 0);
        return {
          response: cachedZip,
          byteLength: Number.isFinite(cl) && cl > 0 ? cl : 0,
          source: 'HIT-EDGE'
        };
      }
    }
  } catch {
    // Proceed if Cache API unavailable in test/dev environment
  }
  return null;
}

export async function setCachedNormalizedZip(
  cacheKey: string,
  normalizedZip: Uint8Array,
  safeFileName: string,
  request?: Request
): Promise<Response> {
  if (normalizedZip.byteLength > 0 && normalizedZip.byteLength <= MAX_SHARED_ISOLATE_ZIP_ITEM_BYTES) {
    if (sharedIsolateZipCache.size >= MAX_SHARED_ISOLATE_ZIP_ENTRIES) {
      const oldestKey = sharedIsolateZipCache.keys().next().value;
      if (oldestKey) sharedIsolateZipCache.delete(oldestKey);
    }
    sharedIsolateZipCache.set(cacheKey, {
      exp: Date.now() + 10 * 60 * 1000,
      bytes: normalizedZip,
      fileName: safeFileName
    });
  }

  const zipResponse = new Response(normalizedZip as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeFileName}.zip"`,
      'Content-Length': String(normalizedZip.byteLength),
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, X-LuantiHub-Cache',
      'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
      'X-LuantiHub-Cache': 'MISS-WARMED'
    }
  });

  try {
    const cache = (globalThis as any).caches?.default;
    if (cache) {
      const puts: Promise<any>[] = [
        cache.put(new Request(cacheKey, { method: 'GET' }), zipResponse.clone())
      ];
      if (request && (request.method || 'GET').toUpperCase() === 'GET') {
        puts.push(cache.put(request, zipResponse.clone()));
      }
      await Promise.all(puts).catch(() => {});
    }
  } catch {
    // Non-blocking cache store
  }

  return zipResponse;
}

import { mkdir, open, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { detectFileType, type FileType } from './domain/file-types.js';
import type { DownloadedFile, ExportFormat } from './impi/client.js';

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // the website's own limit
const IMAGE_EXTENSIONS: Record<string, FileType> = {
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.webp': 'webp',
  '.avif': 'avif',
};

const expandHome = (path: string) => resolve(path.replace(/^~(?=$|[/\\])/, homedir()));

/** Reads an image as base64, refusing anything whose content is not the image its name claims. */
export async function readImage(path: string): Promise<string> {
  const expected = IMAGE_EXTENSIONS[extname(path).toLowerCase()];
  if (!expected) throw new Error('The image must be a PNG, JPEG, WebP or AVIF file.');
  const file = await open(expandHome(path), 'r').catch((cause: unknown) => {
    throw new Error(`Could not open the image: ${path}`, { cause });
  });
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`Not a regular file: ${path}`);
    if (info.size > MAX_IMAGE_BYTES) throw new Error('The image must not exceed 3 MB.');
    const bytes = await file.readFile();
    if (detectFileType(bytes) !== expected) throw new Error(`The file content is not a valid ${expected} image: ${path}`);
    return bytes.toString('base64');
  } finally {
    await file.close();
  }
}

export interface SavedFile {
  path: string;
  bytes: number;
}

/** Saves a download without ever overwriting an existing file. */
export async function saveDownload(
  file: DownloadedFile,
  format: ExportFormat,
  fallbackName: string,
  outputDir?: string,
): Promise<SavedFile> {
  if (detectFileType(file.bytes) !== (format === 'pdf' ? 'pdf' : 'zip')) {
    throw new Error(`IMPI did not return a valid ${format} file; nothing was saved.`);
  }
  return save(file.bytes, safeBaseName(file.suggestedName ?? '') || safeBaseName(fallbackName) || 'marcanet', format, outputDir);
}

/** Saves the sound, video, picture or PDF attached to a mark. The extension follows the content, not IMPI's label. */
export async function saveMarkFile(bytes: Uint8Array, name: string, outputDir?: string): Promise<SavedFile & { fileType: FileType }> {
  const fileType = detectFileType(bytes);
  if (!fileType || fileType === 'zip') throw new Error('IMPI returned a file of an unknown type; nothing was saved.');
  return { ...(await save(bytes, safeBaseName(name), fileType === 'jpeg' ? 'jpg' : fileType, outputDir)), fileType };
}

async function save(bytes: Uint8Array, base: string, extension: string, outputDir?: string): Promise<SavedFile> {
  const dir = expandHome(outputDir || process.env.MARCANET_DOWNLOAD_DIR || '~/Downloads/marcanet');
  await mkdir(dir, { recursive: true });
  for (let n = 0; n < 1000; n++) {
    const path = join(dir, `${base}${n ? `-${n}` : ''}.${extension}`);
    try {
      await writeFile(path, bytes, { flag: 'wx' });
      return { path, bytes: bytes.length };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`Too many files named ${base} in ${dir}.`);
}

/** Drops any folder part, extension, leading dots and characters that are unsafe in file names. */
function safeBaseName(name: string): string {
  return name
    .replace(/^.*[/\\]/s, '')
    .replace(/\.(pdf|xlsx)$/i, '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^[._]+/, '')
    .slice(0, 100);
}

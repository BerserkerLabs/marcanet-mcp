import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_IMAGE_BYTES, readImage, saveDownload } from '../src/files.js';

const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'marcanet-test-')); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true }); });

describe('readImage', () => {
  const put = async (name: string, bytes: Buffer) => { await writeFile(join(dir, name), bytes); return join(dir, name); };

  it('returns a real image as base64', async () => {
    expect(await readImage(await put('a.PNG', PNG))).toBe(PNG.toString('base64'));
  });

  it('refuses files that are not the image they claim to be', async () => {
    const secret = await put('secret.txt', Buffer.from('password'));
    await symlink(secret, join(dir, 'link.png'));
    await expect(readImage(secret)).rejects.toThrow(/PNG, JPEG/);
    await expect(readImage(join(dir, 'link.png'))).rejects.toThrow(/not a valid png/);
    await expect(readImage(await put('a.jpg', PNG))).rejects.toThrow(/not a valid jpeg/);
    await expect(readImage(await put('big.png', Buffer.alloc(MAX_IMAGE_BYTES + 1)))).rejects.toThrow(/3 MB/);
    await expect(readImage(join(dir, 'missing.png'))).rejects.toThrow(/Could not open/);
  });
});

describe('saveDownload', () => {
  const pdf = (suggestedName: string | null, body = 'x') => ({ bytes: Buffer.from(`%PDF-${body}`), suggestedName });

  it('never overwrites', async () => {
    const first = await saveDownload(pdf('r.pdf', 'one'), 'pdf', 'f', dir);
    const second = await saveDownload(pdf('r.pdf', 'two'), 'pdf', 'f', dir);
    expect([first.path, second.path]).toEqual([join(dir, 'r.pdf'), join(dir, 'r-1.pdf')]);
    expect(await readFile(first.path, 'utf8')).toBe('%PDF-one');
    expect(second.bytes).toBe(8);
  });

  it.each([
    ['../../etc/evil.pdf', 'evil.pdf'],
    ['..\\..\\evil.pdf', 'evil.pdf'],
    ['.hidden', 'hidden.pdf'],
    ['run.sh', 'run.sh.pdf'],
    ['a b:c*.pdf', 'a_b_c_.pdf'],
    ['..', 'fallback.pdf'],
    [null, 'fallback.pdf'],
  ])('keeps the server name %j inside the folder', async (name, expected) => {
    await saveDownload(pdf(name), 'pdf', 'fallback', dir);
    expect(await readdir(dir)).toEqual([expected]);
  });

  it('saves nothing when the content is not the promised format', async () => {
    const html = { bytes: Buffer.from('<html>'), suggestedName: 'r.pdf' };
    await expect(saveDownload(html, 'pdf', 'f', dir)).rejects.toThrow(/nothing was saved/);
    await expect(saveDownload(pdf('r'), 'xlsx', 'f', dir)).rejects.toThrow(/valid xlsx/);
    expect(await readdir(dir)).toEqual([]);
  });

  it('uses MARCANET_DOWNLOAD_DIR, creating it when needed', async () => {
    vi.stubEnv('MARCANET_DOWNLOAD_DIR', join(dir, 'new', 'folder'));
    expect((await saveDownload(pdf('r.pdf'), 'pdf', 'f')).path).toBe(join(dir, 'new', 'folder', 'r.pdf'));
  });
});

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';

export interface MediaStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  delete(key: string): Promise<void>;
}

export const MEDIA_KEY = /^(avatars|posts)\/[0-9a-z]{26}\/[0-9a-z]{26}\.(jpg|png|webp)$/;

const EXT_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Local development media store under .data/media. Keys are validated to prevent path traversal. */
export class LocalMediaStore implements MediaStore {
  constructor(private readonly root: string) {}

  private path(key: string): string {
    if (!MEDIA_KEY.test(key)) throw new Error('Invalid media key');
    const p = normalize(join(this.root, key));
    if (!p.startsWith(normalize(this.root))) throw new Error('Invalid media key');
    return p;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
  }

  async get(key: string) {
    try {
      const bytes = await readFile(this.path(key));
      const ext = key.split('.').pop() ?? '';
      return { bytes, contentType: EXT_TYPES[ext] ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

/** In-memory store for tests. */
export class MemoryMediaStore implements MediaStore {
  files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async put(key: string, bytes: Uint8Array, contentType: string) {
    this.files.set(key, { bytes, contentType });
  }
  async get(key: string) {
    return this.files.get(key) ?? null;
  }
  async delete(key: string) {
    this.files.delete(key);
  }
}

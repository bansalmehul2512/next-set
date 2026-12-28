// Reads and writes small JSON files, encrypted when a key is set (always, on a public server).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const PREFIX = 'v1.';

export function parseKey(hex: string): Buffer {
  if (!/^[a-f0-9]{64}$/i.test(hex)) throw new Error('DATA_KEY must be 64 hex characters: openssl rand -hex 32');
  return Buffer.from(hex, 'hex');
}

export function vault(key?: Buffer) {
  function seal(text: string): string {
    if (!key) return text;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }

  function open(stored: string): string {
    if (!stored.startsWith(PREFIX)) return stored; // written before a key was set
    if (!key) throw new Error('Stored data is encrypted. Set DATA_KEY.');
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }

  return {
    /** Null when the file does not exist. */
    async read<T>(file: string): Promise<T | null> {
      try {
        return JSON.parse(open(await readFile(file, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(file: string, value: unknown) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(`${file}.tmp`, seal(JSON.stringify(value)), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    },
  };
}

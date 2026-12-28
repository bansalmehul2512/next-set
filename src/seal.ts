// Encrypts small values that are handed to the browser to keep. Nobody else can read or change them.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

export function sealer(secret: string, purpose: string) {
  const key = createHmac('sha256', secret).update(purpose).digest();
  return {
    seal(value: unknown): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    /** Null unless this server sealed it with the same secret, unchanged. */
    open<T>(sealed: string): T | null {
      const raw = Buffer.from(sealed, 'base64url');
      if (raw.length < 29) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(raw.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
      } catch {
        return null;
      }
    },
  };
}

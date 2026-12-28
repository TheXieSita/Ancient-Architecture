import {sha256} from '@noble/hashes/sha256';

/** 照片以原始文件的 SHA-256 作为唯一标识，与后端一致。 */
export function photoDigest(bytes: ArrayBuffer) {
  return Array.from(sha256(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('');
}

/** 幂等键：同一次操作重试时复用，避免重复扣费或重复执行。 */
export function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

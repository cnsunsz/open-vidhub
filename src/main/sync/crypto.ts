import crypto from 'node:crypto';
import os from 'node:os';

const KDF_ITERATIONS = 210_000;
const KEY_LENGTH = 32;

export interface EncryptedSyncEnvelope {
  format: 'open-vidhub-sync-v1';
  kdf: 'pbkdf2-sha256';
  iterations: number;
  cipher: 'aes-256-gcm';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: number;
  deviceName: string;
}

export function encryptSyncPayload(payload: unknown, passphrase: string): EncryptedSyncEnvelope {
  const trimmed = passphrase.trim();
  if (trimmed.length < 4) {
    throw new Error('同步加密口令长度至少需要 4 位字符');
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(trimmed, salt, KDF_ITERATIONS, KEY_LENGTH, 'sha256');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    format: 'open-vidhub-sync-v1',
    kdf: 'pbkdf2-sha256',
    iterations: KDF_ITERATIONS,
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: Date.now(),
    deviceName: os.hostname(),
  };
}

export function decryptSyncPayload<T>(rawJson: string | EncryptedSyncEnvelope, passphrase: string): T {
  const trimmed = passphrase.trim();
  if (!trimmed) {
    throw new Error('请输入同步解密口令');
  }

  const envelope = (
    typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson
  ) as Partial<EncryptedSyncEnvelope>;

  if (
    envelope?.format !== 'open-vidhub-sync-v1' ||
    envelope?.cipher !== 'aes-256-gcm' ||
    !envelope.salt ||
    !envelope.iv ||
    !envelope.tag ||
    !envelope.ciphertext
  ) {
    throw new Error('云端或导入的文件不是有效的 Open VidHub 加密同步包');
  }

  const iterations =
    typeof envelope.iterations === 'number' && envelope.iterations >= 10_000
      ? envelope.iterations
      : KDF_ITERATIONS;

  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const key = crypto.pbkdf2Sync(trimmed, salt, iterations, KEY_LENGTH, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  try {
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    throw new Error('解密失败：同步口令不正确或同步数据已损坏');
  }
}

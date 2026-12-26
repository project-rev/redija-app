import { describe, expect, it } from 'vitest';
import {
  COOKIE_MAX_AGE_SECONDS,
  COOKIE_PATH,
  REFRESH_COOKIE_NAME,
  type EncryptedSessionPayload,
  buildClearRefreshCookieHeader,
  buildSetRefreshCookieHeader,
  decryptSessionCookie,
  deriveAes256Key,
  encryptSessionCookie,
} from '../../../../api/auth/_sessionCookie';

const HEX_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const OTHER_SECRET = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

const SAMPLE_NOW = Date.now();
const SAMPLE_PAYLOAD: EncryptedSessionPayload = {
  v: 1,
  rt: '1//0gRefreshTokenExemploRedijaApp',
  sub: 'google_sub_12345',
  email: 'pesquisador@usp.br',
  name: 'Pesquisador ABNT',
  picture: 'https://lh3.googleusercontent.com/avatar',
  iat: SAMPLE_NOW,
};

function flipOneByteInBase64Url(encoded: string): string {
  const buf = Buffer.from(encoded, 'base64url');
  buf[0] = buf[0] ^ 0x01;
  return buf.toString('base64url');
}

describe('api/auth/_sessionCookie — AES-256-GCM & Set-Cookie', () => {
  it('faz round-trip encryptSessionCookie -> decryptSessionCookie preservando rt, sub e email', () => {
    const encrypted = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(encrypted.split('.')).toHaveLength(4);
    expect(encrypted).not.toContain(SAMPLE_PAYLOAD.rt);
    expect(encrypted).not.toContain(SAMPLE_PAYLOAD.email);

    const decrypted = decryptSessionCookie(encrypted, HEX_SECRET, SAMPLE_NOW);
    expect(decrypted).toEqual(SAMPLE_PAYLOAD);
  });

  it('gera IVs aleatórios distintos para o mesmo payload', () => {
    const first = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    const second = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    expect(first).not.toBe(second);
    expect(decryptSessionCookie(first, HEX_SECRET, SAMPLE_NOW)).toEqual(SAMPLE_PAYLOAD);
    expect(decryptSessionCookie(second, HEX_SECRET, SAMPLE_NOW)).toEqual(SAMPLE_PAYLOAD);
  });

  it('retorna null quando 1 byte do ciphertext, tag ou IV é adulterado', () => {
    const encrypted = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    const [version, iv, tag, ciphertext] = encrypted.split('.');

    const tamperedIv = [version, flipOneByteInBase64Url(iv), tag, ciphertext].join('.');
    const tamperedTag = [version, iv, flipOneByteInBase64Url(tag), ciphertext].join('.');
    const tamperedCiphertext = [version, iv, tag, flipOneByteInBase64Url(ciphertext)].join('.');

    expect(decryptSessionCookie(tamperedIv, HEX_SECRET, SAMPLE_NOW)).toBeNull();
    expect(decryptSessionCookie(tamperedTag, HEX_SECRET, SAMPLE_NOW)).toBeNull();
    expect(decryptSessionCookie(tamperedCiphertext, HEX_SECRET, SAMPLE_NOW)).toBeNull();
  });

  it('retorna null ao descriptografar com chave diferente ou versão desconhecida', () => {
    const encrypted = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    expect(decryptSessionCookie(encrypted, OTHER_SECRET, SAMPLE_NOW)).toBeNull();

    const wrongVersion = encrypted.replace(/^v1\./, 'v2.');
    expect(decryptSessionCookie(wrongVersion, HEX_SECRET, SAMPLE_NOW)).toBeNull();
    expect(decryptSessionCookie('formato_invalido', HEX_SECRET, SAMPLE_NOW)).toBeNull();
  });

  it('rejeita cookie expirado no servidor quando iat excede COOKIE_MAX_AGE_SECONDS', () => {
    const encrypted = encryptSessionCookie(SAMPLE_PAYLOAD, HEX_SECRET);
    const afterExpiry = SAMPLE_NOW + COOKIE_MAX_AGE_SECONDS * 1000 + 1000;
    expect(decryptSessionCookie(encrypted, HEX_SECRET, afterExpiry)).toBeNull();
  });

  it('rejeita segredos com menos de 32 caracteres e aceita base64/passphrase >= 32 chars', () => {
    expect(() => deriveAes256Key('curto_demais')).toThrow();

    const base64Secret = Buffer.alloc(32, 7).toString('base64');
    const encryptedB64 = encryptSessionCookie(SAMPLE_PAYLOAD, base64Secret);
    expect(decryptSessionCookie(encryptedB64, base64Secret, SAMPLE_NOW)).toEqual(SAMPLE_PAYLOAD);

    const passphrase = 'uma-frase-secreta-bem-longa-para-derivar-sha256-redija';
    const encryptedPass = encryptSessionCookie(SAMPLE_PAYLOAD, passphrase);
    expect(decryptSessionCookie(encryptedPass, passphrase, SAMPLE_NOW)).toEqual(SAMPLE_PAYLOAD);
  });

  it('buildSetRefreshCookieHeader inclui HttpOnly, Secure (em prod), SameSite=Lax e Path=/api/auth', () => {
    const prodHeader = buildSetRefreshCookieHeader('v1.a.b.c', true);
    expect(prodHeader).toContain(`${REFRESH_COOKIE_NAME}=v1.a.b.c`);
    expect(prodHeader).toContain('HttpOnly');
    expect(prodHeader).toContain('Secure');
    expect(prodHeader).toContain('SameSite=Lax');
    expect(prodHeader).toContain(`Path=${COOKIE_PATH}`);
    expect(prodHeader).toContain(`Max-Age=${COOKIE_MAX_AGE_SECONDS}`);

    const devHeader = buildSetRefreshCookieHeader('v1.a.b.c', false);
    expect(devHeader).toContain('HttpOnly');
    expect(devHeader).not.toContain('Secure');
    expect(devHeader).toContain('SameSite=Lax');
    expect(devHeader).toContain(`Path=${COOKIE_PATH}`);
  });

  it('buildClearRefreshCookieHeader limpa o cookie com Max-Age=0', () => {
    const clearProd = buildClearRefreshCookieHeader(true);
    expect(clearProd).toContain(`${REFRESH_COOKIE_NAME}=;`);
    expect(clearProd).toContain('HttpOnly');
    expect(clearProd).toContain('Secure');
    expect(clearProd).toContain(`Path=${COOKIE_PATH}`);
    expect(clearProd).toContain('Max-Age=0');
  });
});

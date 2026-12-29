// 照合用の値と、暗号化
const te = new TextEncoder(), td = new TextDecoder();
export type Bytes = Uint8Array<ArrayBuffer>;
export const b64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const randomId = (bytes = 16) => b64(crypto.getRandomValues(new Uint8Array(bytes)));
export function randomDigits(n: number): string {
  let out = '';
  while (out.length < n) {
    const v = crypto.getRandomValues(new Uint8Array(1))[0]!;
    if (v < 250) out += String(v % 10); // 偏りをなくすため250以上は捨てる
  }
  return out;
}
/** 1つの秘密鍵から、照合用(HMAC)と暗号化用(AES-GCM)の鍵を作る */
export class Keys {
  private constructor(private mac: CryptoKey, private aes: CryptoKey) {}
  static async from(secret: string): Promise<Keys> {
    if (secret.length < 32) throw new Error('APP_SECRET は32文字以上にしてください');
    const base = await crypto.subtle.importKey('raw', te.encode(secret), 'HKDF', false, ['deriveKey']);
    const derive = (info: string, alg: any, use: KeyUsage[]) =>
      crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('v1'), info: te.encode(info) }, base, alg, false, use);
    return new Keys(await derive('mac', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']), await derive('aes', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']));
  }
  async hash(kind: string, value: string): Promise<string> {
    return b64(new Uint8Array(await crypto.subtle.sign('HMAC', this.mac, te.encode(kind + '\0' + value))));
  }
  /** context を混ぜるので、別の行や別の用途に移した暗号文は開けない */
  async sealBytes(context: string, data: Bytes): Promise<Bytes> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(context) }, this.aes, data));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }
  async openBytes(context: string, sealed: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: te.encode(context) }, this.aes, sealed.subarray(12)));
  }
  seal = async (context: string, text: string) => b64(await this.sealBytes(context, te.encode(text)));
  open = async (context: string, sealed: string) => td.decode(await this.openBytes(context, unb64(sealed)));
}

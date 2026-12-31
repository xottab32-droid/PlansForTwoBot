const encoder = new TextEncoder();
async function hmac(key: Uint8Array, value: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw',new Uint8Array(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC',k,encoder.encode(value)));
}
export async function verifyInitData(raw: unknown, token: string, now = Math.floor(Date.now()/1000)): Promise<number|null> {
  if (typeof raw !== 'string' || !raw || raw.length > 16000) return null;
  const p = new URLSearchParams(raw);
  const keys = new Set<string>();
  for (const [k] of p) { if (keys.has(k)) return null; keys.add(k); }
  const hash = p.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const timestamp = p.get('auth_date') ?? '';
  if (!/^\d{1,12}$/.test(timestamp)) return null;
  const age = now-Number(timestamp);
  if (age < -30 || age > 3600) return null;
  p.delete('hash');
  const message = [...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const secret = await hmac(encoder.encode('WebAppData'),token);
  const expected = await hmac(secret,message);
  let mismatch = 0;
  for (let i=0;i<32;i++) mismatch |= expected[i] ^ parseInt(hash.slice(i*2,i*2+2),16);
  if (mismatch) return null;
  try {
    const id = JSON.parse(p.get('user') ?? 'null')?.id;
    return Number.isSafeInteger(id) && id>0 ? id : null;
  } catch { return null; }
}

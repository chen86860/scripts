/***********************************************
> 应用名称：B站国际版视频解锁
> 适配接口：
>   gRPC（改写 x-bili-device-bin 的 mobi_app）
>     bilibili.app.viewunite.v1.View/View            视频详情
>     bilibili.app.playerunite.v1.Player/PlayViewUnite 播放地址
>   REST（改写 query 的 mobi_app 并重新签名）
>     app.bilibili.com/x/v2/space                    空间主页投稿区
>     app.bilibili.com/x/v2/space/archive/cursor     投稿列表
> 作用说明：国际版（mobi_app=iphone_i）部分视频提示「视频不见了」（-404），
>          投稿列表也只到 9 月。服务端只按 mobi_app 过滤（与 appkey / UA 无关），
>          本脚本把 iphone_i 改写为 iphone，其余内容原样保留。
>          注意：DynSpace（空间动态）不要改写，iphone 身份下反而返回为空。
> 验证记录：2026-12-19，build 92400200
>          View / PlayViewUnite：iphone_i → -404，iphone → 0
>          space/archive/cursor vmid=703186600：iphone_i 480 条止于 09-01，iphone 517 条
> 类型说明：http-request 脚本，requires-body=0
> 兼容平台：Shadowrocket / Surge / Loon
***********************************************/

const HEADER = 'x-bili-device-bin';
const FROM = 'iphone_i';
const TO = 'iphone';
const MOBI_APP_FIELD = 4; // bilibili.metadata.device.Device.mobi_app

// 公开 appkey → appsecret（bilibili-API-collect）；国际版 iOS 与粉色版共用
const APP_SECRETS = {
  '27eb53fc9058f8c3': 'c2ed53a74eeefe3cf99fbd01d8c9c375',
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function b64decode(str) {
  const clean = str.replace(/[^A-Za-z0-9+/]/g, '');
  const out = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}

function b64encode(bytes, pad) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : pad ? '=' : '';
    out += i + 2 < bytes.length ? B64[n & 63] : pad ? '=' : '';
  }
  return out;
}

function readVarint(bytes, pos) {
  let value = 0;
  let mul = 1;
  for (;;) {
    const b = bytes[pos++];
    value += (b & 0x7f) * mul;
    mul *= 128;
    if (b < 0x80) return [value, pos];
  }
}

function writeVarint(n) {
  const out = [];
  while (n > 127) {
    out.push((n % 128) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}

const utf8 = (s) => Array.from(unescape(encodeURIComponent(s)), (c) => c.charCodeAt(0));
const fromUtf8 = (bytes) => decodeURIComponent(escape(String.fromCharCode(...bytes)));

// 逐个复制顶层字段，仅替换 mobi_app；返回 null 表示无需改写
function rewriteDevice(bytes) {
  const out = [];
  let changed = false;
  let pos = 0;
  while (pos < bytes.length) {
    const start = pos;
    let tag;
    [tag, pos] = readVarint(bytes, pos);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) {
      [, pos] = readVarint(bytes, pos);
    } else if (wire === 1) {
      pos += 8;
    } else if (wire === 5) {
      pos += 4;
    } else if (wire === 2) {
      let len;
      [len, pos] = readVarint(bytes, pos);
      const value = bytes.slice(pos, pos + len);
      pos += len;
      if (field === MOBI_APP_FIELD && fromUtf8(value) === FROM) {
        const next = utf8(TO);
        out.push(...writeVarint(tag), ...writeVarint(next.length), ...next);
        changed = true;
        continue;
      }
    } else {
      return null; // 未知 wire type，放弃改写
    }
    if (pos > bytes.length) return null;
    out.push(...bytes.slice(start, pos));
  }
  return changed ? out : null;
}

// RFC 1321 MD5，输入为 UTF-8 字节数组
function md5(bytes) {
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  const msg = bytes.slice();
  const bitLen = bytes.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  for (let i = 0; i < 8; i++) msg.push(i < 4 ? (bitLen >>> (8 * i)) & 0xff : Math.floor(bitLen / 2 ** (8 * i)) & 0xff);
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let off = 0; off < msg.length; off += 64) {
    const M = Array.from({ length: 16 }, (_, i) => {
      const p = off + i * 4;
      return (msg[p] | (msg[p + 1] << 8) | (msg[p + 2] << 16) | (msg[p + 3] << 24)) >>> 0;
    });
    let [A, B, C, D] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) [F, g] = [(B & C) | (~B & D), i];
      else if (i < 32) [F, g] = [(D & B) | (~D & C), (5 * i + 1) % 16];
      else if (i < 48) [F, g] = [B ^ C ^ D, (3 * i + 5) % 16];
      else [F, g] = [C ^ (B | ~D), (7 * i) % 16];
      F = (F + A + K[i] + M[g]) >>> 0;
      const s = S[(i >> 4) * 4 + (i % 4)];
      [A, D, C] = [D, C, B];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0]
    .map((w) => [0, 8, 16, 24].map((s) => ((w >>> s) & 0xff).toString(16).padStart(2, '0')).join(''))
    .join('');
}

// 只替换 mobi_app 的值，保持其余参数顺序与编码不变，再按 md5(query + appsecret) 重签
function rewriteUrl(url) {
  const q = url.indexOf('?');
  if (q < 0) return null;
  const parts = url.slice(q + 1).split('&');
  const appkey = parts.find((p) => p.startsWith('appkey='))?.slice(7);
  const secret = APP_SECRETS[appkey];
  const idx = parts.indexOf(`mobi_app=${FROM}`);
  if (!secret || idx < 0 || !parts.some((p) => p.startsWith('sign='))) return null;
  parts[idx] = `mobi_app=${TO}`;
  const query = parts.filter((p) => !p.startsWith('sign=')).join('&');
  return `${url.slice(0, q)}?${query}&sign=${md5(utf8(query + secret))}`;
}

function rewriteHeaders(headers) {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === HEADER);
  if (!key) return;
  const raw = headers[key];
  const rewritten = rewriteDevice(b64decode(raw));
  if (rewritten) headers[key] = b64encode(rewritten, raw.endsWith('='));
}

const headers = $request.headers;
let url = $request.url;
try {
  if (/^https:\/\/app\.bilibili\.com\/x\/v2\/space/.test(url)) {
    url = rewriteUrl(url) ?? url;
  } else {
    rewriteHeaders(headers);
  }
} catch (e) {
  console.log(`B站国际版视频解锁：改写失败 ${e}`);
}

$done({ url, headers });

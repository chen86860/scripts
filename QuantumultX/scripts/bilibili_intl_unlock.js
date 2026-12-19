/***********************************************
> 应用名称：B站国际版视频解锁
> 适配接口：grpc.biliapi.net 视频详情 / 播放地址
>          bilibili.app.viewunite.v1.View/View
>          bilibili.app.playerunite.v1.Player/PlayViewUnite
> 作用说明：国际版（mobi_app=iphone_i）打开部分视频提示「视频不见了」（-404），
>          服务端只按 x-bili-device-bin 中的 mobi_app 过滤。
>          本脚本把该字段从 iphone_i 改写为 iphone，其余字段原样保留。
> 验证记录：2026-12-19，build 92400200，aid 117800416903220
>          device.mobi_app=iphone_i → -404；改为 iphone → 0
> 类型说明：http-request 脚本，requires-body=0
> 兼容平台：Shadowrocket / Surge / Loon
***********************************************/

const HEADER = 'x-bili-device-bin';
const FROM = 'iphone_i';
const TO = 'iphone';
const MOBI_APP_FIELD = 4; // bilibili.metadata.device.Device.mobi_app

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

const headers = $request.headers;
const key = Object.keys(headers).find((k) => k.toLowerCase() === HEADER);

if (key) {
  try {
    const raw = headers[key];
    const rewritten = rewriteDevice(b64decode(raw));
    if (rewritten) headers[key] = b64encode(rewritten, raw.endsWith('='));
  } catch (e) {
    console.log(`B站国际版视频解锁：改写失败 ${e}`);
  }
}

$done({ headers });

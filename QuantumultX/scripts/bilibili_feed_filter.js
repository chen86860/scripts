/**
 * B 站首页推荐流过滤：移除「新号（16 位 mid）且播放量低于阈值」的视频卡片
 * 接口：app.bilibili.com/x/v2/feed/index（JSON）
 * 参数：min_view=10000&notify=1
 *   min_view 播放量阈值；notify=1 时每次过滤发一条通知（测试用）
 */
const args = Object.fromEntries(
  String(typeof $argument === "string" ? $argument : "")
    .split("&")
    .filter(Boolean)
    .map((kv) => kv.split("="))
);
const MIN_VIEW = Number(args.min_view) || 10000;
const NOTIFY = args.notify === "1";

// "343.8万" -> 3438000，"1.2亿" -> 120000000，"9999" -> 9999；无法解析返回 NaN
function parseCount(text) {
  const m = String(text || "").match(/^([\d.]+)\s*(万|亿)?/);
  if (!m) return NaN;
  return Number(m[1]) * (m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1);
}

function isNewAccount(mid) {
  return String(mid || "").length >= 16;
}

let body = $response.body;
try {
  const obj = JSON.parse(body);
  const items = obj && obj.data && obj.data.items;
  if (Array.isArray(items)) {
    const removed = [];
    obj.data.items = items.filter((it) => {
      if (!it || it.goto !== "av" || !it.args) return true;
      const views = parseCount(it.cover_left_text_1);
      if (isNewAccount(it.args.up_id) && views < MIN_VIEW) {
        removed.push(`${it.args.up_name}｜${it.cover_left_text_1}｜${it.title}`);
        return false;
      }
      return true;
    });
    if (removed.length) {
      console.log(`[B站推荐过滤] 移除 ${removed.length} 条:\n${removed.join("\n")}`);
      if (NOTIFY) $notification.post("B站推荐过滤", `移除 ${removed.length} 条`, removed.join("\n"));
      body = JSON.stringify(obj);
    }
  }
} catch (e) {
  console.log(`[B站推荐过滤] 解析失败: ${e}`);
}
$done({ body });

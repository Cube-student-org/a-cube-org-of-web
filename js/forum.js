/**
 * 论坛公共层（列表页与详情页共用）
 *
 * 接口都在后端 /forum/*，身份沿用全站会话：浏览器只带 JWT，
 * 权限判断在 Worker 里做（D1 没有 RLS，前端绕不过去）。
 */

var FORUM_STATUS_META = {
  pending:  { label: '待审核', cls: 'tag-warn' },
  approved: { label: '已发布', cls: 'tag-success' },
  rejected: { label: '已驳回', cls: 'tag-danger' },
};

/* ---------------- 请求封装 ---------------- */

async function forumGet(path) {
  var r = await callWorker(path, null, { method: 'GET' });
  if (!r.ok) throw new Error((r.error && r.error.message) || '请求失败');
  return r.data;
}

async function forumPost(path, body) {
  var r = await callWorker(path, body || {});
  if (!r.ok) throw new Error((r.error && r.error.message) || '请求失败');
  return r.data;
}

async function forumDelete(path) {
  var r = await callWorker(path, null, { method: 'DELETE' });
  if (!r.ok) throw new Error((r.error && r.error.message) || '请求失败');
  return r.data;
}

/* ---------------- 展示辅助 ---------------- */

/** ISO 时间 → 「刚刚 / 12 分钟前 / 3 小时前 / 5 天前 / 2026年9月13日」 */
function forumTime(iso) {
  if (!iso) return '';
  var t = Date.parse(iso);
  if (isNaN(t)) return '';
  var diff = Date.now() - t;
  if (diff < 0) diff = 0;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
  if (diff < 86400 * 1000 * 7) return Math.floor(diff / 86400000) + ' 天前';
  var d = new Date(t);
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

/** 角色徽章（与全站 role-badge 样式一致） */
function forumRoleBadge(role) {
  if (!role || role === 'anon') return '';
  return '<span class="role-badge role-' + escHtml(role) + '">' +
    escHtml(ROLE_LABELS[role] || role) + '</span>';
}

function forumStatusTag(status) {
  var m = FORUM_STATUS_META[status] || { label: status, cls: 'tag-neutral' };
  return '<span class="tag ' + m.cls + '">' + escHtml(m.label) + '</span>';
}

/** 列表摘要：压掉换行，超出截断 */
function forumExcerpt(body, max) {
  var s = String(body || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return s.slice(0, max) + '…';
}

/** 登录后才显示的操作区 */
function forumIsLoggedIn() {
  return !!(typeof currentUser !== 'undefined' && currentUser);
}

/** 当前角色能否在某个板块发帖 */
function forumCanPostIn(cat) {
  var mine = (typeof ROLE_RANK !== 'undefined' && ROLE_RANK[currentRole]) || 0;
  var need = (typeof ROLE_RANK !== 'undefined' && ROLE_RANK[cat.minRole]) || 0;
  return mine >= need;
}

/** 正文按空行分段，其余转义后原样保留换行（不解析 Markdown，避免额外攻击面） */
function forumParagraphs(body) {
  var parts = String(body || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  return parts.map(function (p) {
    return '<p>' + escHtml(p).replace(/\n/g, '<br>') + '</p>';
  }).join('');
}

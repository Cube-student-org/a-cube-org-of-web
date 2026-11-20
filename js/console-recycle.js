/**
 * 管理台「回收站」标签
 *
 * 成绩不做硬删除：一条成绩删掉就无法重算，误操作、盗号、点错按钮都不可逆。
 * 所以删除只打 deleted_at 标记，数据留着，「回收站」里能看到并恢复。
 *
 * 权限由 Worker 强制（前端只管展示，改了也没用）：
 *   reviewer 以上  → 删任意成绩、恢复任意成绩
 *   editor         → 只能删自己提交的待审核成绩
 *   admin          → 独有「彻底删除」
 *
 * 注意 deleted_at / deleted_by 这两个字段在通用代理里被禁写，
 * 必须走 /attempts/moderate，否则会同时打开「复活已删成绩」和
 * 「把在用成绩标成已删」两条路。
 */

var CON_RECYCLE = {
  tab: 'deleted',   // deleted = 回收站，active = 在用成绩
  deleted: [],
  active: [],
  loading: false,
};

/* ---------------- 请求 ---------------- */

async function crModerate(attemptId, action) {
  var r = await callWorker('/attempts/moderate', { attemptId: attemptId, action: action });
  if (!r.ok) throw new Error((r.error && r.error.message) || '操作失败');
  return r.data;
}

async function crFetchRecycle() {
  var r = await callWorker('/attempts/recycle?limit=200', null, { method: 'GET' });
  if (!r.ok) throw new Error((r.error && r.error.message) || '读取回收站失败');
  return (r.data && r.data.items) || [];
}

async function crFetchActive() {
  // 在用的已通过成绩：正常查询即可，RLS 已经把软删除的行过滤掉了
  var res = await db('attempts')
    .select('id,competition_event_id,participant_id,attempt_number,solve_time,' +
            'is_dnf,is_dns,cube_type,status,created_at')
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(200);
  if (res.error) throw new Error(res.error.message);
  return res.data || [];
}

/* ---------------- 渲染 ---------------- */

/** 把一条成绩行拼成「选手 / 赛事项目 / 成绩」三段，缺失的部分给占位而不是空白 */
function crDescribe(r) {
  var part = CON_BASE.partById ? CON_BASE.partById[r.participant_id] : null;
  var ce = CON_BASE.ceById ? CON_BASE.ceById[r.competition_event_id] : null;
  var comp = ce && CON_BASE.compById ? CON_BASE.compById[ce.competition_id] : null;
  var ev = ce && CON_BASE.eventById ? CON_BASE.eventById[ce.event_id] : null;

  var score;
  if (r.is_dnf) score = 'DNF';
  else if (r.is_dns) score = 'DNS';
  else if (r.solve_time != null) score = Number(r.solve_time).toFixed(2) + 's';
  else score = '—';

  return {
    who: part ? part.name : '（选手已删除）',
    where: (comp ? comp.name : '（赛事已删除）') + ' · ' + (ev ? ev.event_name : '（项目已删除）'),
    score: score,
    round: r.attempt_number ? '第 ' + r.attempt_number + ' 次' : '',
  };
}

function crTable(rows, mode) {
  if (!rows.length) {
    return '<p class="con-note">' + (mode === 'deleted' ? '回收站是空的。' : '还没有已通过的成绩。') + '</p>';
  }

  var html = '<div class="table-wrap"><table class="table"><thead><tr>' +
    '<th>选手</th><th>赛事 · 项目</th><th>成绩</th><th>轮次</th>' +
    (mode === 'deleted' ? '<th>删除时间</th>' : '<th>录入时间</th>') +
    '<th class="nowrap">操作</th></tr></thead><tbody>';

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var d = crDescribe(r);
    var when = mode === 'deleted' ? r.deleted_at : r.created_at;

    html += '<tr>' +
      '<td>' + escHtml(d.who) + '</td>' +
      '<td>' + escHtml(d.where) + '</td>' +
      '<td class="nowrap">' + escHtml(d.score) + '</td>' +
      '<td class="nowrap">' + escHtml(d.round) + '</td>' +
      '<td class="nowrap">' + escHtml(forumTime(when)) + '</td>' +
      '<td class="nowrap">';

    if (mode === 'deleted') {
      html += '<button type="button" class="btn btn-primary btn-sm" data-cr="restore" data-id="' + escHtml(r.id) + '">恢复</button> ' +
              '<button type="button" class="btn btn-ghost btn-sm" data-cr="purge" data-id="' + escHtml(r.id) + '">彻底删除</button>';
    } else {
      html += '<button type="button" class="btn btn-ghost btn-sm" data-cr="delete" data-id="' + escHtml(r.id) + '">删除</button>';
    }

    html += '</td></tr>';
  }

  return html + '</tbody></table></div>';
}

function crRender() {
  var host = document.getElementById('cr-body');
  if (!host) return;
  var rows = CON_RECYCLE.tab === 'deleted' ? CON_RECYCLE.deleted : CON_RECYCLE.active;
  host.innerHTML = crTable(rows, CON_RECYCLE.tab);

  var tabs = document.querySelectorAll('[data-cr-tab]');
  for (var i = 0; i < tabs.length; i++) {
    var on = tabs[i].getAttribute('data-cr-tab') === CON_RECYCLE.tab;
    tabs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    tabs[i].classList.toggle('is-on', on);
  }

  var count = document.getElementById('cr-count');
  if (count) {
    count.textContent = CON_RECYCLE.tab === 'deleted'
      ? '回收站 ' + CON_RECYCLE.deleted.length + ' 条'
      : '在用成绩 ' + CON_RECYCLE.active.length + ' 条（最多显示最近 200 条）';
  }
}

/* ---------------- 加载 ---------------- */

async function crLoad() {
  if (CON_RECYCLE.loading) return;
  CON_RECYCLE.loading = true;

  var host = document.getElementById('cr-body');
  if (host) host.innerHTML = '<p class="con-note">正在读取…</p>';

  try {
    if (!CON_BASE.loaded) await conLoadBase();
    var both = await Promise.all([crFetchRecycle(), crFetchActive()]);
    CON_RECYCLE.deleted = both[0];
    CON_RECYCLE.active = both[1];
    crRender();
  } catch (e) {
    if (host) {
      host.innerHTML = '<p class="con-note">' + escHtml(e && e.message ? e.message : '读取失败') +
        '　可以点右上角刷新重试。</p>';
    }
  } finally {
    CON_RECYCLE.loading = false;
  }
}

/* ---------------- 动作 ---------------- */

async function crAct(btn, action, id) {
  if (btn.disabled) return;

  var ask = {
    delete: '删除后会进入回收站，审核员可以恢复。确定删除这条成绩？',
    restore: '恢复后这条成绩会重新出现在成绩列表里。确定恢复？',
    purge: '彻底删除会把数据从数据库里抹掉，之后任何方式都无法找回。确定？',
  }[action];
  if (ask && !confirm(ask)) return;

  btn.disabled = true;
  try {
    await crModerate(id, action);
    showAlert({ delete: '已移入回收站', restore: '已恢复', purge: '已彻底删除' }[action], 'success');
    await crLoad();
  } catch (e) {
    showAlert((e && e.message) || '操作失败', 'error');
    btn.disabled = false;
  }
}

/* ---------------- 挂载 ---------------- */

function crMount(host) {
  host.innerHTML =
    '<div class="con-toolbar">' +
      '<div class="con-toolbar-main">' +
        '<span class="con-toolbar-label" id="cr-count">正在读取…</span>' +
      '</div>' +
      '<div class="con-toolbar-spacer"></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-cr="reload">刷新</button>' +
    '</div>' +
    '<p class="con-note mt-4">' +
      '成绩不做硬删除：删掉就无法重算，所以「删除」只是移进回收站，随时可以恢复。' +
      '只有管理员能彻底删除，且只能对回收站里的成绩操作。' +
    '</p>' +
    '<div class="con-switch mt-5" role="group" aria-label="切换回收站与在用成绩">' +
      '<button type="button" class="con-switch-btn" data-cr-tab="deleted" aria-pressed="true">回收站</button>' +
      '<button type="button" class="con-switch-btn" data-cr-tab="active" aria-pressed="false">在用成绩</button>' +
    '</div>' +
    '<div id="cr-body" class="mt-5"></div>';

  host.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-cr], [data-cr-tab]');
    if (!el || !host.contains(el)) return;

    var tab = el.getAttribute('data-cr-tab');
    if (tab) {
      CON_RECYCLE.tab = tab;
      crRender();
      return;
    }

    var action = el.getAttribute('data-cr');
    if (action === 'reload') { crLoad(); return; }

    var id = el.getAttribute('data-id');
    if (id && ['delete', 'restore', 'purge'].indexOf(action) >= 0) crAct(el, action, id);
  });

  // 首次进入时框架只调 mount、不调 onShow，所以这里要自己拉一次数据
  crLoad();
}

consoleRegister({
  id: 'recycle',
  label: '回收站',
  minRole: 'reviewer',
  order: 45,
  desc: '查看已删除的成绩并恢复；管理员可在此彻底删除。删除一律软删除，不直接从数据库抹掉。',
  mount: crMount,
  onShow: function () { crLoad(); },
});
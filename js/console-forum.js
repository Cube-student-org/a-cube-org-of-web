/**
 * 管理台 · 帖子审核
 *
 * 数据来自 /forum/pending 与 /forum/posts（后者只取最近 20 篇已发布/待审帖子）。
 * 权限边界在 Worker 里：本页只是把「能做什么」画出来。
 */

var conForumState = {
  loaded: false,
  loading: false,
  posts: [],
  comments: [],
  recent: [],
  error: null,
};

function conForumMount(host) {
  host.innerHTML =
    '<div class="con-toolbar">' +
      '<div class="con-toolbar-main">' +
        '<span class="con-toolbar-label" id="cf-count">正在读取…</span>' +
      '</div>' +
      '<div class="con-toolbar-spacer"></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-cf="reload">刷新</button>' +
    '</div>' +
    '<p class="con-note mt-4">' +
      '通过之后帖子立刻对所有人公开。普通成员发的帖子与评论都会先进入这里；' +
      '审核员及以上自己发的直接公开。' +
    '</p>' +
    '<h3 class="con-h3 mt-6">待审帖子</h3>' +
    '<div id="cf-posts" class="mt-4"></div>' +
    '<h3 class="con-h3 mt-6">待审评论</h3>' +
    '<div id="cf-comments" class="mt-4"></div>' +
    '<h3 class="con-h3 mt-6">最近帖子</h3>' +
    '<p class="con-note">最近 20 篇。置顶会排在列表最前；锁定后不能再回复。</p>' +
    '<div id="cf-recent" class="mt-4"></div>';

  host.addEventListener('click', conForumOnClick);
  conForumLoad();
}

function conForumOnClick(e) {
  var btn = e.target.closest('[data-cf]');
  if (!btn) return;
  var act = btn.getAttribute('data-cf');
  var id = Number(btn.getAttribute('data-id') || 0);

  if (act === 'reload') return guard(btn, conForumLoad);
  if (act === 'approve') return guard(btn, function () { return conForumModerate(id, { action: 'approve' }); });
  if (act === 'reject') return guard(btn, function () { return conForumModerate(id, { action: 'reject' }); });
  if (act === 'c-approve') return guard(btn, function () { return conForumModerateComment(id, 'approve'); });
  if (act === 'c-reject') return guard(btn, function () { return conForumModerateComment(id, 'reject'); });
  if (act === 'pin') return guard(btn, function () { return conForumPatchPost(id, { isPinned: btn.getAttribute('data-on') === '1' }); });
  if (act === 'lock') return guard(btn, function () { return conForumPatchPost(id, { isLocked: btn.getAttribute('data-on') === '1' }); });
  if (act === 'delete') return guard(btn, function () { return conForumDelete(id); });
}

async function conForumLoad() {
  if (conForumState.loading) return;
  conForumState.loading = true;
  renderLoading('#cf-posts', '正在读取待审帖子…');
  renderLoading('#cf-comments', '正在读取待审评论…');
  renderLoading('#cf-recent', '正在读取最近帖子…');

  try {
    var [pending, recent] = await Promise.all([
      forumGet('/forum/pending'),
      forumGet('/forum/posts?pageSize=20'),
    ]);
    conForumState.posts = (pending && pending.posts) || [];
    conForumState.comments = (pending && pending.comments) || [];
    conForumState.recent = (recent && recent.posts) || [];
    conForumState.error = null;
  } catch (err) {
    conForumState.error = err.message || '读取失败';
    conForumState.posts = [];
    conForumState.comments = [];
    conForumState.recent = [];
  }

  conForumState.loading = false;
  conForumRender();
}

function conForumRender() {
  var total = conForumState.posts.length + conForumState.comments.length;
  conSetTabCount('forum', total);
  setText('#cf-count', conForumState.error
    ? '读取失败：' + conForumState.error
    : (total ? '待审核 ' + total + ' 项（帖子 ' + conForumState.posts.length +
              ' · 评论 ' + conForumState.comments.length + '）' : '待审队列是空的'));

  conForumRenderPosts();
  conForumRenderComments();
  conForumRenderRecent();
}

function conForumRenderPosts() {
  var rows = conForumState.posts;
  if (!rows.length) {
    renderEmpty('#cf-posts', '没有待审帖子', '普通成员发帖后会出现在这里。');
    return;
  }
  setHtml('#cf-posts',
    '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th scope="col">标题</th><th scope="col">板块</th><th scope="col">作者</th>' +
      '<th scope="col">提交时间</th><th scope="col">操作</th>' +
    '</tr></thead><tbody>' +
    rows.map(function (p) {
      return '<tr>' +
        '<td><a href="post.html?id=' + encodeURIComponent(p.id) + '" target="_blank" rel="noopener">' +
          escHtml(p.title) + '</a></td>' +
        '<td>' + escHtml(p.categoryName || '') + '</td>' +
        '<td>' + escHtml(p.authorName || '') + '</td>' +
        '<td>' + escHtml(forumTime(p.createdAt)) + '</td>' +
        '<td class="nowrap">' +
          '<button type="button" class="btn btn-primary btn-sm" data-cf="approve" data-id="' + p.id + '">通过</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cf="reject" data-id="' + p.id + '">驳回</button>' +
        '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div>');
}

function conForumRenderComments() {
  var rows = conForumState.comments;
  if (!rows.length) {
    renderEmpty('#cf-comments', '没有待审评论', '普通成员发表评论后会出现在这里。');
    return;
  }
  setHtml('#cf-comments',
    '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th scope="col">评论内容</th><th scope="col">所属帖子</th><th scope="col">作者</th>' +
      '<th scope="col">时间</th><th scope="col">操作</th>' +
    '</tr></thead><tbody>' +
    rows.map(function (c) {
      return '<tr>' +
        '<td>' + escHtml(forumExcerpt(c.body, 60)) + '</td>' +
        '<td><a href="post.html?id=' + encodeURIComponent(c.postId) + '" target="_blank" rel="noopener">' +
          escHtml(c.postTitle || ('#' + c.postId)) + '</a></td>' +
        '<td>' + escHtml(c.authorName || '') + '</td>' +
        '<td>' + escHtml(forumTime(c.createdAt)) + '</td>' +
        '<td class="nowrap">' +
          '<button type="button" class="btn btn-primary btn-sm" data-cf="c-approve" data-id="' + c.id + '">通过</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cf="c-reject" data-id="' + c.id + '">驳回</button>' +
        '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div>');
}

function conForumRenderRecent() {
  var rows = conForumState.recent;
  if (!rows.length) {
    renderEmpty('#cf-recent', '论坛还没有帖子', '等第一篇帖子通过审核后会出现在这里。');
    return;
  }
  setHtml('#cf-recent',
    '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th scope="col">标题</th><th scope="col">板块</th><th scope="col">状态</th>' +
      '<th scope="col" class="num">回复</th><th scope="col">操作</th>' +
    '</tr></thead><tbody>' +
    rows.map(function (p) {
      var status = p.status === 'approved'
        ? '<span class="tag tag-success">已发布</span>'
        : forumStatusTag(p.status);
      return '<tr>' +
        '<td><a href="post.html?id=' + encodeURIComponent(p.id) + '" target="_blank" rel="noopener">' +
          escHtml(p.title) + '</a>' +
          (p.isPinned ? ' <span class="tag tag-info">置顶</span>' : '') +
          (p.isLocked ? ' <span class="tag tag-neutral">锁定</span>' : '') + '</td>' +
        '<td>' + escHtml(p.categoryName || '') + '</td>' +
        '<td>' + status + '</td>' +
        '<td class="num">' + Number(p.replyCount || 0) + '</td>' +
        '<td class="nowrap">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cf="pin" data-id="' + p.id +
            '" data-on="' + (p.isPinned ? '0' : '1') + '">' + (p.isPinned ? '取消置顶' : '置顶') + '</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-cf="lock" data-id="' + p.id +
            '" data-on="' + (p.isLocked ? '0' : '1') + '">' + (p.isLocked ? '解锁' : '锁定') + '</button> ' +
          '<button type="button" class="btn btn-danger-quiet btn-sm" data-cf="delete" data-id="' + p.id + '">删除</button>' +
        '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table></div>');
}

/* ---------------- 写操作 ---------------- */

async function conForumModerate(id, body) {
  await forumPost('/forum/posts/' + id + '/moderate', body);
  showAlert(body.action === 'approve' ? '帖子已通过' : '帖子已驳回', 'success');
  await conForumLoad();
}

async function conForumModerateComment(id, action) {
  await forumPost('/forum/comments/' + id + '/moderate', { action: action });
  showAlert(action === 'approve' ? '评论已通过' : '评论已驳回', 'success');
  await conForumLoad();
}

async function conForumPatchPost(id, patch) {
  await forumPost('/forum/posts/' + id + '/moderate', patch);
  showAlert('已更新', 'success');
  await conForumLoad();
}

async function conForumDelete(id) {
  if (!confirm('确定删除这篇帖子？评论会一并删除，无法恢复。')) return;
  await forumDelete('/forum/posts/' + id);
  showAlert('已删除', 'success');
  await conForumLoad();
}

/* ---------------- 挂载 ---------------- */

consoleRegister({
  id: 'forum',
  label: '帖子审核',
  minRole: 'reviewer',
  order: 35,
  desc: '审核普通成员发布的帖子与评论，管理已发布帖子的置顶、锁定与删除。',
  mount: conForumMount,
  onShow: function () { conForumLoad(); },
});

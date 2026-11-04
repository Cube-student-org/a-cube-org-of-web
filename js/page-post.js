/**
 * 帖子详情页
 *
 * GET /forum/posts/:id 返回 { post, comments }
 * 待审/驳回的帖子只有作者本人和审核员能看到（后端已判，前端只是别把入口画出来）。
 */

var postState = {
  id: 0,
  post: null,
  comments: [],
  replyTo: null,   // { id, name }
};

document.addEventListener('DOMContentLoaded', async function () {
  await authReady;

  postState.id = Number(qsParam('id'));
  if (!postState.id) {
    renderError('#post-detail', '地址里缺少帖子编号');
    return;
  }

  bindPostEvents();
  await loadPost();
});

/* ---------------- 事件 ---------------- */

function bindPostEvents() {
  var detail = document.getElementById('post-detail');
  if (detail) {
    detail.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'like') guard(btn, toggleLike);
      if (action === 'delete') guard(btn, deletePost);
      if (action === 'approve' || action === 'reject') guard(btn, function () { return moderatePost(action); });
      if (action === 'pin') guard(btn, function () { return moderatePost(null, { isPinned: !postState.post.isPinned }); });
      if (action === 'lock') guard(btn, function () { return moderatePost(null, { isLocked: !postState.post.isLocked }); });
    });
  }

  var comments = document.getElementById('post-comments');
  if (comments) {
    comments.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'reply') {
        startReply(Number(btn.getAttribute('data-id')), btn.getAttribute('data-name') || '');
      }
      if (action === 'c-approve' || action === 'c-reject') {
        guard(btn, function () { return moderateComment(Number(btn.getAttribute('data-id')), action === 'c-approve' ? 'approve' : 'reject'); });
      }
    });
  }

  var form = document.getElementById('comment-form');
  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      guard(document.getElementById('comment-submit'), submitComment);
    });
  }

  var cancelReply = document.getElementById('reply-cancel');
  if (cancelReply) cancelReply.addEventListener('click', clearReply);
}

/* ---------------- 读取与渲染 ---------------- */

async function loadPost() {
  renderLoading('#post-detail', '正在读取帖子…');
  hide(document.getElementById('comment-section'));

  var data;
  try {
    data = await forumGet('/forum/posts/' + postState.id);
  } catch (e) {
    renderError('#post-detail', e.message);
    return;
  }

  postState.post = data.post;
  postState.comments = data.comments || [];

  renderPost();
  renderComments();
  renderCommentComposer();
}

function renderPost() {
  var p = postState.post;
  var canReview = isReviewerOrAbove();
  var isOwner = forumIsLoggedIn() && currentUser && p.authorId === currentUser.id;
  var badges = '';
  if (p.isPinned) badges += '<span class="tag tag-info">置顶</span>';
  if (p.isLocked) badges += '<span class="tag tag-neutral">已锁定</span>';
  if (p.status !== 'approved') badges += forumStatusTag(p.status);

  var actions = '';
  if (forumIsLoggedIn()) {
    actions += '<button class="btn btn-ghost btn-sm" data-action="like" type="button" aria-pressed="' +
      (p.likedByMe ? 'true' : 'false') + '">' +
      (p.likedByMe ? '已赞' : '点赞') + ' ' + Number(p.likeCount || 0) + '</button>';
  } else {
    actions += '<a class="btn btn-ghost btn-sm" href="login.html?next=' +
      encodeURIComponent('post.html?id=' + p.id) + '">登录后点赞</a>';
  }

  if (canReview && p.status !== 'approved') {
    actions += '<button class="btn btn-primary btn-sm" data-action="approve" type="button">通过</button>' +
               '<button class="btn btn-ghost btn-sm" data-action="reject" type="button">驳回</button>';
  }
  if (canReview) {
    actions += '<button class="btn btn-ghost btn-sm" data-action="pin" type="button">' +
      (p.isPinned ? '取消置顶' : '置顶') + '</button>' +
      '<button class="btn btn-ghost btn-sm" data-action="lock" type="button">' +
      (p.isLocked ? '解锁' : '锁定') + '</button>';
  }
  if (canReview || (isOwner && p.status !== 'approved')) {
    actions += '<button class="btn btn-danger-quiet btn-sm" data-action="delete" type="button">删除</button>';
  }

  setHtml('#post-detail',
    '<article class="forum-post">' +
      '<div class="forum-post-head">' +
        '<a class="forum-post-cat" href="posts.html">' + escHtml(p.categoryName || '论坛') + '</a>' +
        '<div class="forum-post-badges">' + badges + '</div>' +
        '<h1 class="forum-post-title">' + escHtml(p.title) + '</h1>' +
        '<div class="forum-post-meta">' +
          '<span>' + escHtml(p.authorName || '用户') + '</span>' +
          forumRoleBadge(p.authorRole) +
          '<span>' + escHtml(forumTime(p.createdAt)) + '</span>' +
          '<span>' + Number(p.viewCount || 0) + ' 次浏览</span>' +
        '</div>' +
      '</div>' +
      '<div class="forum-post-body">' + forumParagraphs(p.body) + '</div>' +
      (p.isLocked ? '<p class="forum-locked-note">本帖已锁定，不能再回复。</p>' : '') +
      '<div class="forum-post-actions">' + actions + '</div>' +
    '</article>');

  setText('#post-crumb', p.title);
}

function renderComments() {
  var section = document.getElementById('comment-section');
  var host = document.getElementById('post-comments');
  if (!section || !host) return;

  section.hidden = false;
  setText('#comment-title', '评论（' + countApproved(postState.comments) + '）');

  if (!postState.comments.length) {
    renderEmpty('#post-comments', '还没有评论', '登录后可以参与讨论。');
    return;
  }

  // 后端已压平为两层：parentId 要么为空，要么指向一条一级评论
  var tops = postState.comments.filter(function (c) { return !c.parentId; });
  var childrenOf = {};
  postState.comments.forEach(function (c) {
    if (c.parentId) {
      (childrenOf[c.parentId] = childrenOf[c.parentId] || []).push(c);
    }
  });

  host.innerHTML = '<ul class="forum-comments">' + tops.map(function (c) {
    var kids = childrenOf[c.id] || [];
    return '<li class="forum-comment" id="c' + c.id + '">' +
      commentHtml(c) +
      (kids.length ? '<ul class="forum-comments-children">' +
        kids.map(function (k) { return '<li class="forum-comment">' + commentHtml(k) + '</li>'; }).join('') +
      '</ul>' : '') +
    '</li>';
  }).join('') + '</ul>';
}

function countApproved(list) {
  return list.filter(function (c) { return c.status === 'approved'; }).length;
}

function commentHtml(c) {
  var pending = c.status !== 'approved';
  var canReview = isReviewerOrAbove();
  var actions = '';

  if (forumIsLoggedIn() && postState.post && !postState.post.isLocked) {
    actions += '<button class="link-btn" type="button" data-action="reply" data-id="' + c.id +
      '" data-name="' + escHtml(c.authorName || '') + '">回复</button>';
  }
  if (canReview && pending) {
    actions += '<button class="link-btn" type="button" data-action="c-approve" data-id="' + c.id + '">通过</button>' +
      '<button class="link-btn" type="button" data-action="c-reject" data-id="' + c.id + '">驳回</button>';
  }

  return '<div class="fc-head">' +
      '<span class="fc-name">' + escHtml(c.authorName || '用户') + '</span>' +
      forumRoleBadge(c.authorRole) +
      '<span class="fc-time">' + escHtml(forumTime(c.createdAt)) + '</span>' +
      (pending ? forumStatusTag(c.status) : '') +
    '</div>' +
    '<div class="fc-body">' + forumParagraphs(c.body) + '</div>' +
    (actions ? '<div class="fc-actions">' + actions + '</div>' : '');
}

function renderCommentComposer() {
  var gate = document.getElementById('comment-gate');
  var form = document.getElementById('comment-form');
  if (!gate || !form) return;
  var p = postState.post;

  if (p.isLocked) {
    gate.hidden = false;
    gate.innerHTML = '<p class="forum-locked-note">本帖已锁定，不能再回复。</p>';
    form.hidden = true;
    return;
  }
  if (!forumIsLoggedIn()) {
    gate.hidden = false;
    gate.innerHTML = '<p class="muted">想参与讨论？<a href="login.html?next=' +
      encodeURIComponent('post.html?id=' + p.id) + '">登录</a>后即可评论。</p>';
    form.hidden = true;
    return;
  }
  gate.hidden = true;
  gate.innerHTML = '';
  form.hidden = false;
}

/* ---------------- 操作 ---------------- */

async function toggleLike(btn) {
  var r = await forumPost('/forum/posts/' + postState.id + '/like');
  postState.post.likedByMe = r.liked;
  postState.post.likeCount = r.likeCount;
  var label = (r.liked ? '已赞' : '点赞') + ' ' + r.likeCount;
  // guard() 在 finally 里会把文字恢复成点击前的值，这里同步更新那份快照，
  // 否则按钮会闪回「点赞 0」——数据其实已经变了。
  btn._idleLabel = label;
  btn.textContent = label;
  btn.setAttribute('aria-pressed', r.liked ? 'true' : 'false');
}

async function moderatePost(action, patch) {
  var body = patch || { action: action };
  await forumPost('/forum/posts/' + postState.id + '/moderate', body);
  showAlert('已更新', 'success');
  await loadPost();
}

async function moderateComment(id, action) {
  await forumPost('/forum/comments/' + id + '/moderate', { action: action });
  showAlert(action === 'approve' ? '评论已通过' : '评论已驳回', 'success');
  await loadPost();
}

async function deletePost() {
  if (!confirm('确定删除这篇帖子？删除后无法恢复，评论也会一并消失。')) return;
  await forumDelete('/forum/posts/' + postState.id);
  showAlert('已删除', 'success');
  setTimeout(function () { location.href = 'posts.html'; }, 600);
}

/* ---------------- 评论与回复 ---------------- */

function startReply(id, name) {
  postState.replyTo = { id: id, name: name };
  var hint = document.getElementById('reply-hint');
  if (hint) {
    hint.hidden = false;
    setText('#reply-hint-text', '正在回复 ' + name);
  }
  var box = document.getElementById('comment-box');
  if (box) {
    box.focus();
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function clearReply() {
  postState.replyTo = null;
  var hint = document.getElementById('reply-hint');
  if (hint) hint.hidden = true;
}

async function submitComment() {
  var box = document.getElementById('comment-box');
  var errEl = document.getElementById('comment-error');
  var text = (box && box.value || '').trim();

  if (errEl) errEl.hidden = true;
  if (!text) return showCommentError('评论不能为空');
  if (text.length > 2000) return showCommentError('评论最多 2000 个字');

  var body = { body: text };
  if (postState.replyTo) body.parentId = postState.replyTo.id;

  try {
    var r = await forumPost('/forum/posts/' + postState.id + '/comments', body);
    if (box) box.value = '';
    clearReply();
    showAlert(r.status === 'approved' ? '评论已发布' : '评论已提交，等待审核', 'info');
    await loadPost();
  } catch (e) {
    showCommentError(e.message);
  }
}

function showCommentError(msg) {
  var el = document.getElementById('comment-error');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

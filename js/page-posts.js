/**
 * 论坛列表页
 *
 * 数据流：GET /forum/posts?page&pageSize&category&q&mine
 *   默认只返回已通过的帖子；mine=1 时才返回自己的全部状态（含待审、驳回）。
 * 板块按 minRole 过滤发帖权限，但浏览一律开放。
 */

var FORUM_PAGE_SIZE = 20;

var postsState = {
  page: 1,
  category: '',
  q: '',
  mine: false,
  categories: [],
  total: 0,
};

document.addEventListener('DOMContentLoaded', async function () {
  await authReady;

  // 「只看我的」依赖登录态，匿名时没有意义
  var mineWrap = document.getElementById('forum-mine-wrap');
  if (mineWrap && forumIsLoggedIn()) mineWrap.hidden = false;

  bindPostsEvents();
  await loadCategories();
  await loadPosts();
});

/* ---------------- 事件 ---------------- */

function bindPostsEvents() {
  var searchForm = document.getElementById('forum-search-form');
  if (searchForm) {
    searchForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = document.getElementById('forum-search');
      postsState.q = (input && input.value || '').trim();
      postsState.page = 1;
      loadPosts();
    });
  }

  var mine = document.getElementById('forum-mine');
  if (mine) {
    mine.addEventListener('change', function () {
      postsState.mine = !!mine.checked;
      postsState.page = 1;
      loadPosts();
    });
  }

  var composeBtn = document.getElementById('forum-compose-btn');
  if (composeBtn) {
    composeBtn.addEventListener('click', function () {
      if (!forumIsLoggedIn()) {
        location.href = 'login.html?next=' + encodeURIComponent('posts.html');
        return;
      }
      toggleCompose(true);
    });
  }

  var cancel = document.getElementById('compose-cancel');
  if (cancel) cancel.addEventListener('click', function () { toggleCompose(false); });

  var form = document.getElementById('compose-form');
  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      guard(document.getElementById('compose-submit'), submitPost);
    });
  }

  // 板块胶囊：事件委托，避免逐个绑定
  var chips = document.getElementById('forum-cats');
  if (chips) {
    chips.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cat]');
      if (!btn) return;
      postsState.category = btn.getAttribute('data-cat') || '';
      postsState.page = 1;
      syncCatChips();
      loadPosts();
    });
  }

  var pager = document.getElementById('forum-pager');
  if (pager) {
    pager.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-page]');
      if (!btn) return;
      var p = Number(btn.getAttribute('data-page'));
      if (!p || p === postsState.page) return;
      postsState.page = p;
      loadPosts();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
}

/* ---------------- 板块 ---------------- */

async function loadCategories() {
  var host = document.getElementById('forum-cats');
  try {
    var data = await forumGet('/forum/categories');
    postsState.categories = (data && data.categories) || [];
  } catch (e) {
    if (host) host.innerHTML = '';
    return;
  }

  if (host) {
    host.innerHTML = '<button type="button" class="forum-chip is-active" data-cat="">全部</button>' +
      postsState.categories.map(function (c) {
        return '<button type="button" class="forum-chip" data-cat="' + escHtml(c.slug) + '">' +
          escHtml(c.name) + '</button>';
      }).join('');
  }

  // 发帖表单的板块下拉：只列自己有权限发的板块
  var sel = document.getElementById('compose-category');
  if (sel) {
    var allowed = postsState.categories.filter(forumCanPostIn);
    sel.innerHTML = allowed.map(function (c) {
      return '<option value="' + escHtml(c.id) + '">' + escHtml(c.name) + '</option>';
    }).join('');
    if (!allowed.length) {
      sel.innerHTML = '<option value="">当前角色暂无可发帖的板块</option>';
    }
  }
}

function syncCatChips() {
  $$('#forum-cats [data-cat]').forEach(function (b) {
    b.classList.toggle('is-active', (b.getAttribute('data-cat') || '') === postsState.category);
  });
}

/* ---------------- 列表 ---------------- */

async function loadPosts() {
  var host = document.getElementById('post-list');
  if (!host) return;
  renderLoading('#post-list', '正在读取帖子…');

  var qs = [
    'page=' + encodeURIComponent(postsState.page),
    'pageSize=' + FORUM_PAGE_SIZE,
  ];
  if (postsState.category) qs.push('category=' + encodeURIComponent(postsState.category));
  if (postsState.q) qs.push('q=' + encodeURIComponent(postsState.q));
  if (postsState.mine) qs.push('mine=1');

  var data;
  try {
    data = await forumGet('/forum/posts?' + qs.join('&'));
  } catch (e) {
    renderError('#post-list', e.message);
    setText('#forum-count', '读取失败');
    hide(document.getElementById('forum-pager'));
    return;
  }

  var posts = (data && data.posts) || [];
  postsState.total = (data && data.total) || 0;

  setText('#forum-count', postsState.mine
    ? '我的帖子（含待审），共 ' + postsState.total + ' 篇'
    : '共 ' + postsState.total + ' 篇帖子');

  if (!posts.length) {
    var emptyText = postsState.mine ? '你还没有发过帖子' : '这个板块还没有帖子';
    var emptyHint = postsState.mine
      ? '点右上角「发帖」写下第一篇。'
      : '登录后可以发起新的话题；发的帖子会先进入审核，通过后公开。';
    renderEmpty('#post-list', emptyText, emptyHint);
    hide(document.getElementById('forum-pager'));
    return;
  }

  host.innerHTML = '<ul class="forum-list">' + posts.map(postRowHtml).join('') + '</ul>';
  renderPager();
}

function postRowHtml(p) {
  var badges = '';
  if (p.isPinned) badges += '<span class="tag tag-info">置顶</span>';
  if (p.isLocked) badges += '<span class="tag tag-neutral">已锁定</span>';
  if (postsState.mine) badges += forumStatusTag(p.status);

  return '<li class="forum-item">' +
    '<a class="forum-item-main" href="post.html?id=' + encodeURIComponent(p.id) + '">' +
      '<div class="forum-item-top">' +
        badges +
        '<h3 class="forum-item-title">' + escHtml(p.title) + '</h3>' +
      '</div>' +
      '<p class="forum-item-excerpt">' + escHtml(forumExcerpt(p.body, 110)) + '</p>' +
      '<div class="forum-item-meta">' +
        '<span class="forum-cat">' + escHtml(p.categoryName || '') + '</span>' +
        '<span>' + escHtml(p.authorName || '用户') + '</span>' +
        forumRoleBadge(p.authorRole) +
        '<span>' + escHtml(forumTime(p.lastReplyAt || p.createdAt)) + '</span>' +
      '</div>' +
    '</a>' +
    '<div class="forum-item-stats">' +
      '<span title="回复数">' + Number(p.replyCount || 0) + ' 回复</span>' +
      '<span title="浏览数">' + Number(p.viewCount || 0) + ' 浏览</span>' +
      '<span title="点赞数">' + Number(p.likeCount || 0) + ' 赞</span>' +
    '</div>' +
  '</li>';
}

function renderPager() {
  var host = document.getElementById('forum-pager');
  if (!host) return;
  var pages = Math.max(1, Math.ceil(postsState.total / FORUM_PAGE_SIZE));
  if (pages <= 1) { host.hidden = true; host.innerHTML = ''; return; }

  var cur = postsState.page;
  var prev = cur > 1 ? '<button class="btn btn-ghost btn-sm" data-page="' + (cur - 1) + '">上一页</button>' : '';
  var next = cur < pages ? '<button class="btn btn-ghost btn-sm" data-page="' + (cur + 1) + '">下一页</button>' : '';
  host.innerHTML = prev + '<span class="forum-pager-info">第 ' + cur + ' / ' + pages + ' 页</span>' + next;
  host.hidden = false;
}

/* ---------------- 发帖 ---------------- */

function toggleCompose(on) {
  var panel = document.getElementById('compose');
  if (!panel) return;
  panel.hidden = !on;
  if (on) {
    var t = document.getElementById('compose-title');
    if (t) t.focus();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function submitPost() {
  var catSel = document.getElementById('compose-category');
  var titleEl = document.getElementById('compose-title');
  var bodyEl = document.getElementById('compose-body');
  var errEl = document.getElementById('compose-error');

  var categoryId = Number(catSel && catSel.value);
  var title = (titleEl && titleEl.value || '').trim();
  var body = (bodyEl && bodyEl.value || '').trim();

  if (errEl) errEl.hidden = true;
  if (!categoryId) return showComposeError('请选择板块');
  if (!title) return showComposeError('标题不能为空');
  if (title.length > 80) return showComposeError('标题最多 80 个字');
  if (!body) return showComposeError('正文不能为空');
  if (body.length > 10000) return showComposeError('正文最多 10000 个字');

  try {
    var r = await forumPost('/forum/posts', { categoryId: categoryId, title: title, body: body });
    if (titleEl) titleEl.value = '';
    if (bodyEl) bodyEl.value = '';
    toggleCompose(false);

    if (r.status === 'approved') {
      showAlert('已发布', 'success');
    } else {
      showAlert('已提交，等待审核通过后公开', 'info');
    }

    postsState.mine = true;
    var mineBox = document.getElementById('forum-mine');
    if (mineBox) mineBox.checked = true;
    postsState.page = 1;
    loadPosts();
  } catch (e) {
    showComposeError(e.message);
  }
}

function showComposeError(msg) {
  var el = document.getElementById('compose-error');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

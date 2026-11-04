-- ============================================
-- 论坛数据模型（Cloudflare D1 / SQLite）
--
-- 为什么论坛放 D1 而不是 Supabase：
--   论坛是读多写多、与成绩系统无事务关联的独立模块。放 D1 可以让
--   两个系统各自演进，论坛的高频读写也不会占用 Postgres 的配额。
--
-- 身份仍然来自 Supabase Auth：
--   Worker 用 Supabase 的 access_token 验出 uid 与角色，再写 D1。
--   D1 没有 RLS，权限判断全部在 Worker 里完成（见 worker.js forum* 段）。
--
-- 作者信息冗余存储（author_name / author_role）：
--   跨库无法 JOIN，列表页若逐条回查 Supabase 会变成 N+1。
--   代价是用户改名后历史帖显示旧昵称——可接受，且审核/管理页可按 uid 校正。
--
-- 执行方式（二选一）：
--   wrangler d1 execute cube-forum --remote --file=cf-workers/schema-d1.sql
--   Cloudflare 控制台 → D1 → 该数据库 → Console → 粘贴执行
-- 可重复执行：全部 IF NOT EXISTS。
-- ============================================

-- ---------- 板块 ----------
CREATE TABLE IF NOT EXISTS forum_categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    slug        TEXT    NOT NULL UNIQUE,
    name        TEXT    NOT NULL,
    description TEXT    DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    -- 在该板块发帖所需的最低角色：user / editor / reviewer / admin
    min_role    TEXT    NOT NULL DEFAULT 'user',
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 帖子 ----------
CREATE TABLE IF NOT EXISTS forum_posts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id   INTEGER NOT NULL REFERENCES forum_categories(id) ON DELETE RESTRICT,
    author_id     TEXT    NOT NULL,              -- Supabase auth.users.id (UUID)
    author_name   TEXT    NOT NULL,              -- 冗余：发帖时的昵称
    author_role   TEXT    NOT NULL DEFAULT 'user',
    title         TEXT    NOT NULL,
    body          TEXT    NOT NULL,
    status        TEXT    NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'rejected')),
    is_pinned     INTEGER NOT NULL DEFAULT 0,
    is_locked     INTEGER NOT NULL DEFAULT 0,
    view_count    INTEGER NOT NULL DEFAULT 0,
    reply_count   INTEGER NOT NULL DEFAULT 0,    -- 仅统计 approved 评论
    last_reply_at TEXT,
    reviewed_by   TEXT,
    reviewed_at   TEXT,
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_forum_posts_list
    ON forum_posts (status, is_pinned DESC, last_reply_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_forum_posts_category
    ON forum_posts (category_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_forum_posts_author
    ON forum_posts (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_forum_posts_pending
    ON forum_posts (status, created_at) WHERE status = 'pending';

-- ---------- 评论（parent_id 支持楼中楼，只做一层） ----------
CREATE TABLE IF NOT EXISTS forum_comments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id     INTEGER NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    parent_id   INTEGER REFERENCES forum_comments(id) ON DELETE CASCADE,
    author_id   TEXT    NOT NULL,
    author_name TEXT    NOT NULL,
    author_role TEXT    NOT NULL DEFAULT 'user',
    body        TEXT    NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_forum_comments_post
    ON forum_comments (post_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_forum_comments_parent
    ON forum_comments (parent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_forum_comments_pending
    ON forum_comments (status, created_at) WHERE status = 'pending';

-- ---------- 点赞（一人一帖一次） ----------
CREATE TABLE IF NOT EXISTS forum_likes (
    post_id    INTEGER NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    user_id    TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (post_id, user_id)
);

-- ---------- 初始板块 ----------
INSERT OR IGNORE INTO forum_categories (slug, name, description, sort_order, min_role) VALUES
    ('notice',   '公告',     '组织通知、制度变更与重要事项。',       10, 'editor'),
    ('general',  '综合讨论',  '想聊什么聊什么，与魔方有关无关都行。', 20, 'user'),
    ('cube',     '魔方技术',  '手法、公式、器材、训练方法。',         30, 'user'),
    ('event',    '赛事交流',  '比赛报名、赛后复盘、成绩讨论。',       40, 'user');

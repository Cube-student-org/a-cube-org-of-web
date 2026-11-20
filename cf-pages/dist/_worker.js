/**
 * ⚠️ 本文件是 cf-workers/worker.js 的副本，用于 Cloudflare **Pages 高级模式** 部署。
 *    改代码请改 cf-workers/worker.js，然后执行：
 *        cp cf-workers/worker.js cf-pages/dist/_worker.js
 *
 * 为什么要有这份：本机/国内网络对 *.workers.dev 是「DNS 污染 + SNI 阻断」双重封锁
 * （TCP 能连上但 TLS 握手被掐断，改 hosts 无效），而实测 *.pages.dev 完全可用。
 * Pages 高级模式接受与 Worker 完全相同的 Module 语法（export default { fetch }），
 * 因此同一份代码无需改动即可迁移，得到国内可访问的 <项目名>.pages.dev 域名。
 *
 * 部署方式见 cf-pages/README.md。
 * 论坛用到的 D1 绑定（FORUM_DB）需要在 Pages 项目设置里单独添加，见该文档。
 *
 * ---------------------------------------------------------------------------
 *
/**
 * 魔方比赛成绩系统 - Cloudflare Workers 单文件版
 * 适用于 Cloudflare 网页控制台的在线编辑器（单文件 Worker，无 import 依赖）。
 *
 * 四个安全端点（同域名下不同路径）：
 *   POST /submit-attempt      成绩提交（编辑员以上，服务端定状态）
 *   POST /review-attempt      审核成绩（审核员+，防自审）
 *   POST /assign-role         角色管理（管理员，只能授低于管理员的角色）
 *   POST /admin-create-user   管理员建号（仅管理员；用 service_role 调 Auth Admin 建 auth.users）
 *
 * 通用数据代理（业务表 CRUD 全部经此，浏览器不再直连 Supabase 数据表）：
 *   GET  /api/<table>?<rest查询>    读取（匿名可访问公开数据，RLS 生效）
 *   POST /api/<table>               插入（要求登录 JWT，RLS 生效）
 *   PATCH/DELETE /api/<table>?<筛选> 更新/删除（要求登录 JWT，RLS 生效）
 *   —— 所有请求以调用者 JWT 身份转发到 PostgREST，权限由数据库 RLS 强制。
 *
 * 认证代理（浏览器不引入 supabase-js、不持有 Supabase URL/Key）：
 *   POST /api/auth/login     {code,password} → 换 access/refresh token
 *   POST /api/auth/refresh   {refresh_token} → 刷新 access token
 *   POST /api/auth/logout    {refresh_token} → 使会话失效
 *   POST /api/auth/password  Bearer + {new_password} → 修改密码
 *   GET  /api/auth/user      Bearer → 当前用户信息
 *   —— 前端持久化 token，并随 /api/* 请求带 Authorization: Bearer <access>。
 *
 * 环境变量（在 Worker → Settings → Variables 配置）：
 *   SUPABASE_URL              如 https://xxxx.supabase.co
 *   SUPABASE_ANON_KEY        Supabase Anon Key（公开可下发；仅作 apikey 头，权限由 RLS 强制）
 *   SUPABASE_SERVICE_ROLE_KEY Supabase Service Role Key（仅服务端用，绝不下发浏览器；
 *                            且只用于 /admin-create-user 调 Auth Admin API 建号；
 *                            数据面操作仍走调用者 JWT + RLS，不被 service_role 绕过）
 *
 * 安全说明：本 Worker 的【数据面】操作（提交/审核/改角色）均以调用者的登录 JWT 身份执行，
 * 由数据库 RLS 在数据库层强制权限。SERVICE_ROLE_KEY 仅用于管理员建号这一天然高权限动作，
 * 永不下发到浏览器，因此 Workers 环境不存在可滥用数据面的高权限凭证。
 *
 * 部署：Cloudflare 控制台 → Workers & Pages → Create → 粘贴本文件 → Save and deploy
 */

/**
 * 魔方比赛成绩系统 - Cloudflare Workers 单文件版
 * 适用于 Cloudflare 网页控制台的在线编辑器（单文件 Worker，无 import 依赖）。
 *
 * 四个安全端点（同域名下不同路径）：
 *   POST /submit-attempt      成绩提交（编辑员以上，服务端定状态）
 *   POST /review-attempt      审核成绩（审核员+，防自审）
 *   POST /assign-role         角色管理（管理员，只能授低于管理员的角色）
 *   POST /admin-create-user   管理员建号（仅管理员；用 service_role 调 Auth Admin 建 auth.users）
 *
 * 通用数据代理（业务表 CRUD 全部经此，浏览器不再直连 Supabase 数据表）：
 *   GET  /api/<table>?<rest查询>    读取（匿名可访问公开数据，RLS 生效）
 *   POST /api/<table>               插入（要求登录 JWT，RLS 生效）
 *   PATCH/DELETE /api/<table>?<筛选> 更新/删除（要求登录 JWT，RLS 生效）
 *   —— 所有请求以调用者 JWT 身份转发到 PostgREST，权限由数据库 RLS 强制。
 *
 * 认证代理（浏览器不引入 supabase-js、不持有 Supabase URL/Key）：
 *   POST /api/auth/login     {code,password} → 换 access/refresh token
 *   POST /api/auth/refresh   {refresh_token} → 刷新 access token
 *   POST /api/auth/logout    {refresh_token} → 使会话失效
 *   POST /api/auth/password  Bearer + {new_password} → 修改密码
 *   GET  /api/auth/user      Bearer → 当前用户信息
 *   —— 前端持久化 token，并随 /api/* 请求带 Authorization: Bearer <access>。
 *
 * 环境变量（在 Worker → Settings → Variables 配置）：
 *   SUPABASE_URL              如 https://xxxx.supabase.co
 *   SUPABASE_ANON_KEY        Supabase Anon Key（公开可下发；仅作 apikey 头，权限由 RLS 强制）
 *   SUPABASE_SERVICE_ROLE_KEY Supabase Service Role Key（仅服务端用，绝不下发浏览器；
 *                            且只用于 /admin-create-user 调 Auth Admin API 建号；
 *                            数据面操作仍走调用者 JWT + RLS，不被 service_role 绕过）
 *
 * 安全说明：本 Worker 的【数据面】操作（提交/审核/改角色）均以调用者的登录 JWT 身份执行，
 * 由数据库 RLS 在数据库层强制权限。SERVICE_ROLE_KEY 仅用于管理员建号这一天然高权限动作，
 * 永不下发到浏览器，因此 Workers 环境不存在可滥用数据面的高权限凭证。
 *
 * 部署：Cloudflare 控制台 → Workers & Pages → Create → 粘贴本文件 → Save and deploy
 */

// ============ 工具函数 ============

// 用调用者 JWT 向 Supabase Auth 换取用户身份 → { uid } 或抛错
async function verifyCallerJwt(env, authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw httpError(401, "未登录");
  }
  const token = authHeader.slice("Bearer ".length);
  const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env.SUPABASE_ANON_KEY,
    },
  });
  if (!resp.ok) throw httpError(401, "身份验证失败");
  const user = await resp.json();
  if (!user || !user.id) throw httpError(401, "身份验证失败");
  return { uid: user.id, token };
}

// 从数据库现读调用者角色（以调用者身份走 RLS，profiles 策略允许登录用户读 role）→ 角色或 null
async function fetchUserRole(env, uid, token) {
  const resp = await supabaseRest(env, token, "/rest/v1/profiles", "GET", `select=role&id=eq.${uid}`);
  const rows = await resp.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0].role || null;
}

// 调用 Supabase REST（PostgREST），以调用者身份（userToken）执行，RLS 生效
// 参数顺序：env, userToken, path, method, params(查询串), body(可选对象)
async function supabaseRest(env, userToken, path, method = "GET", params = "", body) {
  const headers = {
    Authorization: `Bearer ${userToken}`,
    apikey: env.SUPABASE_ANON_KEY,
    "Content-Type": "application/json",
  };
  if (body !== undefined) headers["Prefer"] = "return=representation";
  const resp = await fetch(`${env.SUPABASE_URL}${path}?${params}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return resp;
}

// 调用 Supabase Auth Admin API（仅用于建号），以 service_role 身份执行。
// 注意：service_role 仅存在于 Worker 服务端环境变量，永不下发浏览器；
// 且只用于 Auth Admin（创建用户），数据面操作仍走调用者 JWT + RLS。
async function supabaseAdminRest(env, path, method = "POST", body) {
  const headers = {
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    "Content-Type": "application/json",
  };
  const resp = await fetch(`${env.SUPABASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return resp;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, prefer",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ "Content-Type": "application/json" }, corsHeaders()),
  });
}

/**
 * 自定义 HTTP 错误类型
 * @typedef {Error & {httpStatus: number}} HttpError
 */

/**
 * 构造一个带 HTTP 状态码的错误对象
 * @param {number} status HTTP 状态码
 * @param {string} message 错误信息
 * @returns {HttpError}
 */
function httpError(status, message) {
  // 用 Object.assign 构造，让 TS 推断出带 httpStatus 的对象（避免 Error 赋值兼容性报错）
  return Object.assign(new Error(message), { httpStatus: status });
}

/**
 * 从错误对象安全提取信息（不泄露堆栈/内部细节）
 * @param {unknown} e
 */
function errorBody(e) {
  const err = /** @type {HttpError} */ (e);
  const status = err.httpStatus || 500;
  const message = status === 500 ? "服务器内部错误" : err.message;
  return json({ error: message }, status);
}

/**
 * Supabase Auth(GoTrue) 的英文报错 → 能直接指导下一步操作的中文。
 * 这些文案会原样出现在前端 toast 上（如「登录失败：用户ID或密码不正确」），
 * 所以宁可说清「该怎么办」，也不要直接透出 "Invalid login credentials"。
 */
const AUTH_MSG_ZH = {
  "Invalid login credentials": "用户ID或密码不正确",
  "User not found": "用户ID或密码不正确",
  "Email not confirmed": "该账号邮箱未确认：请在 Supabase 里对该用户勾选 Auto Confirm",
  "Invalid Refresh Token": "登录状态已失效，请重新登录",
  "Refresh Token Not Found": "登录状态已失效，请重新登录",
};
/** 把认证错误换成对应中文，未收录的保持原文 */
function zhAuthError(e) {
  if (!e) return e;
  const zh = AUTH_MSG_ZH[e.message];
  return zh ? Object.assign(new Error(zh), { httpStatus: e.httpStatus }) : e;
}

// ============ 端点 1：成绩提交 ============
const SUBMIT_ALLOWED_FIELDS = [
  "competition_event_id", "participant_id", "attempt_number",
  "solve_time", "cube_type", "scramble", "move_count", "tps",
  "solve_steps", "step_comments", "is_dnf", "is_plus_two",
  "is_dns", "video_url", "notes",
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUBE_TYPES = ["smart", "non_smart"];

/**
 * 外链字段的协议白名单。
 *
 * video_url 会被前端原样拼进 <a href="...">（js/page-results.js），而页面没有 CSP，
 * 所以 javascript: / data: / vbscript: 一旦入库，就是「录入员投毒 → 任何浏览者点击即执行」的
 * 存储型 XSS。escHtml 只转义 HTML 实体，管不了协议，必须在这里按协议白名单过滤。
 *
 * 空值按「没填」处理，返回 null。
 */
function sanitizeLinkUrl(v, label = "链接") {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw httpError(400, `${label} 必须是字符串`);
  const s = v.trim();
  if (!s) return null;
  if (s.length > 500) throw httpError(400, `${label} 最多 500 字`);
  let parsed;
  try {
    parsed = new URL(s);
  } catch (_) {
    throw httpError(400, `${label} 必须是完整的 http(s) 链接`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw httpError(400, `${label} 只允许 http/https 链接`);
  }
  return s;
}

/** 校验 UUID 格式，非法返回 false */
function isUuid(v) {
  return typeof v === "string" && UUID_RE.test(v);
}

async function submitAttempt(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const role = await fetchUserRole(env, uid, token);
  if (!["editor", "reviewer", "admin"].includes(role)) {
    throw httpError(403, "需要编辑员及以上权限才能提交成绩");
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    throw httpError(400, "请求体必须是 JSON 对象");
  }

  // 严格输入校验
  if (!isUuid(body.competition_event_id) || !isUuid(body.participant_id)) {
    throw httpError(400, "competition_event_id / participant_id 必须是合法 UUID");
  }
  if (!CUBE_TYPES.includes(body.cube_type)) {
    throw httpError(400, "cube_type 只能是 smart 或 non_smart");
  }
  // attempt_number：转字符串后非空（数据库为 TEXT）
  if (body.attempt_number === undefined || body.attempt_number === null || String(body.attempt_number).trim() === "") {
    throw httpError(400, "attempt_number 不能为空");
  }
  // solve_time：-1 → DNF，-2 → DNS（哨兵值），否则必须为非负数
  let solveTime = null;
  let isDnf = false;
  let isDns = false;
  if (body.solve_time !== undefined && body.solve_time !== null && body.solve_time !== "") {
    const t = Number(body.solve_time);
    if (!Number.isFinite(t)) {
      throw httpError(400, "solve_time 必须是非负数字，或 -1(DNF) / -2(DNS)");
    }
    if (t === -1) { isDnf = true; }
    else if (t === -2) { isDns = true; }
    else if (t < 0) { throw httpError(400, "solve_time 非法：只能用 -1(DNF) / -2(DNS) 或非负数"); }
    else { solveTime = t; }
  }
  // move_count / tps：若非空则须为有限非负数值
  for (const nf of ["move_count", "tps"]) {
    if (body[nf] !== undefined && body[nf] !== null && body[nf] !== "") {
      const v = Number(body[nf]);
      if (!Number.isFinite(v) || v < 0) {
        throw httpError(400, `${nf} 必须是非负数`);
      }
    }
  }
  // is_dnf / is_plus_two：布尔或"true"/"false"
  for (const bf of ["is_dnf", "is_plus_two"]) {
    if (body[bf] !== undefined && body[bf] !== null && body[bf] !== "") {
      const s = String(body[bf]).toLowerCase();
      if (s !== "true" && s !== "false") {
        throw httpError(400, `${bf} 必须是布尔值`);
      }
    }
  }

  const record = { submitted_by: uid };
  for (const f of SUBMIT_ALLOWED_FIELDS) {
    // solve_time 由哨兵值单独处理，跳过；is_dnf/is_dns 由哨兵翻译后覆盖
    if (f === "solve_time") continue;
    // video_url 是唯一的外链字段，额外过一遍协议白名单
    if (f === "video_url") {
      const url = sanitizeLinkUrl(body.video_url, "video_url");
      if (url) record.video_url = url;
      continue;
    }
    if (body[f] !== undefined && body[f] !== null && body[f] !== "") record[f] = body[f];
  }
  // 哨兵翻译：-1 → DNF，-2 → DNS；有哨兵时 solve_time 存 null
  if (isDnf) {
    record.solve_time = null;
    record.is_dnf = true;
    record.is_dns = false;
  } else if (isDns) {
    record.solve_time = null;
    record.is_dns = true;
    record.is_dnf = false;
  } else if (solveTime !== null) {
    record.solve_time = solveTime;
  }
  // 规范化数值类型
  if (record.move_count !== undefined) record.move_count = Number(record.move_count);
  if (record.tps !== undefined) record.tps = Number(record.tps);
  record.attempt_number = String(record.attempt_number);
  record.status = role === "admin" ? "approved" : "pending";

  const resp = await supabaseRest(env, token, "/rest/v1/attempts", "POST", "select=id,status", record);
  if (!resp.ok) {
    const err = await resp.json().catch(() => null);
    throw httpError(500, (err && err.message) || "提交失败");
  }
  const inserted = await resp.json();
  const row = Array.isArray(inserted) ? inserted[0] : inserted;
  return json({ ok: true, id: row && row.id, status: row && row.status });
}

// ============ 端点 2：审核成绩 ============
async function reviewAttempt(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const role = await fetchUserRole(env, uid, token);
  if (role !== "reviewer" && role !== "admin") throw httpError(403, "需要审核员及以上权限");

  const body = await request.json().catch(() => null);
  const { attemptId, action } = body || {};
  if (!isUuid(attemptId) || !["approve", "reject"].includes(action)) {
    throw httpError(400, "参数错误：attemptId 必须是合法 UUID，action 只能是 approve/reject");
  }
  const status = action === "approve" ? "approved" : "rejected";

  const targetResp = await supabaseRest(env, token, "/rest/v1/attempts", "GET", `select=id,status,submitted_by&id=eq.${attemptId}`);
  if (!targetResp.ok) throw httpError(500, "查询成绩失败");
  const targets = await targetResp.json();
  const target = Array.isArray(targets) ? targets[0] : null;
  if (!target) throw httpError(404, "成绩不存在");
  if (target.submitted_by === uid) throw httpError(403, "不能审核自己提交的成绩");
  if (target.status !== "pending") throw httpError(400, "只能审核待审核状态的成绩");

  // 乐观锁：PATCH 带 status=eq.pending 过滤，若已被其他审核员先处理则影响 0 行 → 拒绝
  // （解决并发 approve/reject 相互覆盖）
  const updResp = await supabaseRest(env, token, "/rest/v1/attempts", "PATCH", `id=eq.${attemptId}&status=eq.pending&select=id`, { status, reviewed_by: uid, reviewed_at: new Date().toISOString() });
  if (!updResp.ok) {
    const err = await updResp.json().catch(() => null);
    throw httpError(500, (err && err.message) || "审核失败");
  }
  const updated = await updResp.json();
  const updatedRow = Array.isArray(updated) ? updated[0] : updated;
  if (!updatedRow || !updatedRow.id) {
    throw httpError(409, "该成绩已被处理，请刷新后重试"); // 并发下未命中（0 行）→ 冲突
  }
  return json({ ok: true, status });
}

// ============ 端点 2b：成绩软删除 / 回收站 / 恢复 / 彻底删除 ============
// 为什么不走通用代理：deleted_at / deleted_by 在 PROXY_READONLY_COLUMNS 里被禁写。
// 放任前端 PATCH 这两个字段，等于同时打开两条路——
//   ① 把一条已删除的成绩「复活」；
//   ② 把一条在用的成绩标记成已删除（绕过删除权限，且它立刻从所有人视野里消失）。
//
// 为什么不直接 DELETE：成绩删掉无法重算，一次误操作或一次盗号都不可逆，
// 所以删除只打标记，数据留着，审核员能捞回来。
//
// 为什么这里要用 service_role：attempts 的读策略要求 deleted_at IS NULL，
// 已删除的行对所有人（含审核员）不可见，用调用者 JWT 连自己都查不到，没法恢复。
// 因此回收站读取与恢复走 service_role，权限判断在上面用 role 做——这是本文件里
// 少数几处绕过 RLS 的地方，所以判断必须写死、不能依赖调用方传值。
async function moderateAttempt(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const role = await fetchUserRole(env, uid, token);
  const isReviewer = role === "reviewer" || role === "admin";
  if (!isReviewer && role !== "editor") throw httpError(403, "需要编辑员及以上权限");

  const body = await request.json().catch(() => null);
  const { attemptId, action } = body || {};
  if (!isUuid(attemptId) || !["delete", "restore", "purge"].includes(action)) {
    throw httpError(400, "参数错误：attemptId 必须是合法 UUID，action 只能是 delete/restore/purge");
  }

  const readResp = await supabaseAdminRest(env, `/rest/v1/attempts?select=id,status,submitted_by,deleted_at&id=eq.${attemptId}`, "GET");
  if (!readResp.ok) throw httpError(500, "查询成绩失败");
  const rows = await readResp.json();
  const target = Array.isArray(rows) ? rows[0] : null;
  if (!target) throw httpError(404, "成绩不存在");

  if (action === "delete") {
    // 编辑员只能删自己的待审提交；审核员以上可删任意（与原来的删除策略一致）
    if (!isReviewer && (target.submitted_by !== uid || target.status !== "pending")) {
      throw httpError(403, "只能删除自己提交的待审核成绩");
    }
    if (target.deleted_at) throw httpError(400, "该成绩已在回收站中");

    // 乐观锁：过滤条件带 deleted_at=is.null，并发重复删除时影响 0 行 → 409
    const upd = await supabaseAdminRest(env,
      `/rest/v1/attempts?id=eq.${attemptId}&deleted_at=is.null&select=id`,
      "PATCH",
      { deleted_at: new Date().toISOString(), deleted_by: uid });
    if (!upd.ok) {
      const err = await upd.json().catch(() => null);
      throw httpError(500, (err && err.message) || "删除失败");
    }
    const out = await upd.json();
    if (!Array.isArray(out) || !out.length) throw httpError(409, "该成绩已被处理，请刷新后重试");
    return json({ ok: true, action: "delete" });
  }

  if (action === "restore") {
    if (!isReviewer) throw httpError(403, "需要审核员及以上权限");
    if (!target.deleted_at) throw httpError(400, "该成绩没有被删除");

    const upd = await supabaseAdminRest(env,
      `/rest/v1/attempts?id=eq.${attemptId}&deleted_at=not.is.null&select=id`,
      "PATCH",
      { deleted_at: null, deleted_by: null });
    if (!upd.ok) {
      const err = await upd.json().catch(() => null);
      throw httpError(500, (err && err.message) || "恢复失败");
    }
    const out = await upd.json();
    if (!Array.isArray(out) || !out.length) throw httpError(409, "该成绩状态已变化，请刷新后重试");
    return json({ ok: true, action: "restore" });
  }

  // purge：彻底删除。只允许管理员，且只能对「已在回收站」的行操作——
  // 否则它就是一条绕过软删除、直接抹掉在用成绩的捷径。
  if (role !== "admin") throw httpError(403, "只有管理员可以彻底删除成绩");
  if (!target.deleted_at) throw httpError(400, "只能彻底删除回收站中的成绩");

  const del = await supabaseAdminRest(env, `/rest/v1/attempts?id=eq.${attemptId}&deleted_at=not.is.null`, "DELETE");
  if (!del.ok) {
    const err = await del.json().catch(() => null);
    throw httpError(500, (err && err.message) || "彻底删除失败");
  }
  return json({ ok: true, action: "purge" });
}

// 回收站列表：只返回被软删除的行。同样用 service_role（RLS 对已删除行不可见），
// 权限用 role 卡在审核员以上。关联的人名/项目名交给前端用已有的 CON_BASE 索引去换，
// 避免在这里依赖 PostgREST 的关系名。
async function listRecycle(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const role = await fetchUserRole(env, uid, token);
  if (role !== "reviewer" && role !== "admin") throw httpError(403, "需要审核员及以上权限");

  const url = new URL(request.url);
  const limit = intParam(url.searchParams.get("limit"), 100, 1, 200);

  const resp = await supabaseAdminRest(env,
    `/rest/v1/attempts?select=id,competition_event_id,participant_id,attempt_number,solve_time,` +
    `is_dnf,is_plus_two,is_dns,cube_type,status,submitted_by,deleted_at,deleted_by` +
    `&deleted_at=not.is.null&order=deleted_at.desc&limit=${limit}`,
    "GET");
  if (!resp.ok) throw httpError(500, "读取回收站失败");
  const rows = await resp.json();
  const items = Array.isArray(rows) ? rows : [];
  return json({ items, total: items.length });
}

// ============ 端点 3：角色管理 ============
const ASSIGNABLE_ROLES = ["user", "editor", "reviewer"];

async function assignRole(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const myRole = await fetchUserRole(env, uid, token);
  if (myRole !== "admin") throw httpError(403, "需要管理员权限");

  const body = await request.json().catch(() => null);
  const { userId, role } = body || {};
  if (!isUuid(userId) || !ASSIGNABLE_ROLES.includes(role)) {
    throw httpError(400, "参数错误：userId 必须是合法 UUID，role 只能是 user/editor/reviewer");
  }
  if (userId === uid) throw httpError(400, "不能修改自己的角色");

  const targetResp = await supabaseRest(env, token, "/rest/v1/profiles", "GET", `select=id,role&id=eq.${userId}`);
  if (!targetResp.ok) throw httpError(500, "查询目标用户失败");
  const targets = await targetResp.json();
  const target = Array.isArray(targets) ? targets[0] : null;
  if (!target) throw httpError(404, "目标用户不存在");
  if (target.role === "admin") throw httpError(403, "不能修改其他管理员的角色");

  // 若目标用户在查询后被删除，PATCH 影响 0 行 → 检测并返回错误（避免虚假成功）
  const updResp = await supabaseRest(env, token, "/rest/v1/profiles", "PATCH", `id=eq.${userId}&select=id`, { role, updated_at: new Date().toISOString() });
  if (!updResp.ok) {
    const err = await updResp.json().catch(() => null);
    throw httpError(500, (err && err.message) || "修改角色失败");
  }
  const updated = await updResp.json();
  const updatedRow = Array.isArray(updated) ? updated[0] : updated;
  if (!updatedRow || !updatedRow.id) {
    throw httpError(404, "目标用户不存在或已被删除"); // 查询后删除 → 0 行受影响
  }
  return json({ ok: true, role });
}

// ============ 端点 4：管理员建号 ============
const CREATE_ALLOWED_ROLES = ["user", "editor", "reviewer"]; // 管理员不能创建管理员

// 登录ID → 确定的 auth email（与前端 signIn 映射一致）
function loginCodeToEmail(code) {
  return code + "@cube.local";
}

async function adminCreateUser(request, env) {
  const { uid, token } = await verifyCallerJwt(env, request.headers.get("Authorization"));
  const role = await fetchUserRole(env, uid, token);
  if (role !== "admin") throw httpError(403, "需要管理员权限");

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw httpError(400, "请求体必须是 JSON 对象");

  const { user_code, password, role: newRole, nickname } = body;
  if (!user_code || typeof user_code !== "string" || user_code.trim() === "") {
    throw httpError(400, "用户ID不能为空");
  }
  const code = user_code.trim();
  if (!/^[A-Za-z0-9_]{1,32}$/.test(code)) {
    throw httpError(400, "用户ID只能包含字母/数字/下划线，最长32位");
  }
  if (!password || typeof password !== "string" || password.length < 6) {
    throw httpError(400, "初始密码至少6位");
  }
  if (!CREATE_ALLOWED_ROLES.includes(newRole)) {
    throw httpError(400, "角色只能是 user/editor/reviewer（管理员不可由他人创建）");
  }

  // 1) 用 Auth Admin API 创建 auth.users（service_role，仅服务端）
  const email = loginCodeToEmail(code);
  const createResp = await supabaseAdminRest(env, "/auth/v1/admin/users", "POST", {
    email: email,
    password: password,
    email_confirm: true,
    user_metadata: { username: nickname || code },
  });
  if (!createResp.ok) {
    let msg = "创建账号失败";
    try {
      const e = await createResp.json();
      if (e && e.message) msg = e.message;
      else if (e && e.msg) msg = e.msg;
    } catch (_) {}
    if (createResp.status === 422) msg = "该用户ID已存在";
    throw httpError(createResp.status === 422 ? 409 : (createResp.status || 500), msg);
  }
  const created = await createResp.json();
  const newId = created && created.id;
  if (!newId) throw httpError(500, "创建账号失败：未返回用户ID");

  // 2) 覆盖默认 user_code / role / 昵称（handle_new_user 触发器已建 profile，这里更新）
  const updResp = await supabaseAdminRest(env, `/rest/v1/profiles?id=eq.${newId}`, "PATCH", {
    user_code: code,
    role: newRole,
    username: nickname || code,
    updated_at: new Date().toISOString(),
  });
  if (!updResp.ok) {
    let msg = "账号已创建，但资料（ID/角色/昵称）未完全写入，请到用户管理重试或手动修正";
    try { const e = await updResp.json(); if (e && e.message) msg = e.message; } catch (_) {}
    throw httpError(500, msg);
  }
  return json({ ok: true, id: newId, user_code: code, role: newRole });
}

// ============ 论坛模块（Cloudflare D1）============
// 帖子与评论存 D1；身份仍来自 Supabase Auth。
// D1 没有 RLS，所以权限判断全部在本层完成——改前端绕不过。
// Worker 需绑定 D1：wrangler.toml 里 binding = "FORUM_DB"。
//
// 审核规则与成绩系统保持一致：
//   普通用户发帖/评论 → pending；审核员以上 → 直接 approved；
//   作者能看到自己的 pending 内容，其他人看不到。

const FORUM_RANK = { user: 1, editor: 2, reviewer: 3, admin: 4 };
const canReviewForum = (role) => (FORUM_RANK[role] || 0) >= 3;

function forumDb(env) {
  if (!env || !env.FORUM_DB) {
    throw httpError(500, "论坛数据库未绑定：请在 Worker 设置里添加 D1 绑定 FORUM_DB");
  }
  return env.FORUM_DB;
}

/** 整数参数：缺失/非法/越界一律回落到默认值，避免 SQL 里出现 NaN */
function intParam(v, def, min, max) {
  if (v === null || v === undefined || String(v).trim() === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** 文本校验：去首尾空白、拦空串、拦超长，并剔除控制字符 */
function forumText(v, maxLen, label) {
  if (typeof v !== "string") throw httpError(400, `${label}不能为空`);
  const s = v.trim();
  if (!s) throw httpError(400, `${label}不能为空`);
  if (s.length > maxLen) throw httpError(400, `${label}最多 ${maxLen} 个字`);
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * 解析调用者身份；匿名或无有效 token 返回 null（不抛错，供公开读接口使用）。
 * 过期的会话不应该让公开页面变成 401。
 */
async function forumIdentity(request, env) {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  try {
    const { uid, token } = await verifyCallerJwt(env, authHeader);
    const role = (await fetchUserRole(env, uid, token)) || "user";
    let name = "用户";
    try {
      const resp = await supabaseRest(env, token, "/rest/v1/profiles", "GET",
        `select=username,user_code&id=eq.${uid}`);
      const rows = await resp.json();
      const p = Array.isArray(rows) ? rows[0] : null;
      if (p && (p.username || p.user_code)) name = p.username || p.user_code;
    } catch (_) { /* 昵称取不到不影响发帖，回落默认值 */ }
    return { uid, role, name };
  } catch (_) {
    return null;
  }
}

async function requireForumIdentity(request, env) {
  const me = await forumIdentity(request, env);
  if (!me) throw httpError(401, "需要登录");
  return me;
}

const POST_FIELDS = `
  p.id, p.category_id, p.author_id, p.author_name, p.author_role,
  p.title, p.body, p.status, p.is_pinned, p.is_locked,
  p.view_count, p.reply_count, p.last_reply_at, p.created_at, p.updated_at,
  c.slug AS category_slug, c.name AS category_name,
  (SELECT COUNT(*) FROM forum_likes l WHERE l.post_id = p.id) AS like_count
`;

function postRow(r, likedByMe) {
  return {
    id: r.id,
    categoryId: r.category_id,
    categorySlug: r.category_slug,
    categoryName: r.category_name,
    authorId: r.author_id,
    authorName: r.author_name,
    authorRole: r.author_role,
    title: r.title,
    body: r.body,
    status: r.status,
    isPinned: !!r.is_pinned,
    isLocked: !!r.is_locked,
    viewCount: r.view_count,
    replyCount: r.reply_count,
    lastReplyAt: r.last_reply_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    likeCount: Number(r.like_count || 0),
    likedByMe: !!likedByMe,
  };
}

/** GET /forum/categories */
async function forumCategories(env) {
  const rows = await forumDb(env).prepare(
    "SELECT id, slug, name, description, sort_order, min_role FROM forum_categories ORDER BY sort_order, id"
  ).all();
  return (rows.results || []).map((c) => ({
    id: c.id, slug: c.slug, name: c.name, description: c.description,
    minRole: c.min_role, sortOrder: c.sort_order,
  }));
}

/**
 * GET /forum/posts?category=&q=&page=&pageSize=&mine=1
 * 默认只返回 approved；mine=1 返回自己的全部状态（需登录）。
 */
async function forumListPosts(url, env, me) {
  const db = forumDb(env);
  const page = intParam(url.searchParams.get("page"), 1, 1, 100000);
  const pageSize = intParam(url.searchParams.get("pageSize"), 20, 1, 50);
  const offset = (page - 1) * pageSize;
  const category = (url.searchParams.get("category") || "").trim();
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
  const mine = url.searchParams.get("mine") === "1";

  const where = [];
  const binds = [];

  if (mine) {
    if (!me) throw httpError(401, "需要登录");
    where.push("p.author_id = ?");
    binds.push(me.uid);
  } else {
    where.push("p.status = 'approved'");
  }
  if (category) {
    where.push("c.slug = ?");
    binds.push(category);
  }
  if (q) {
    where.push("(p.title LIKE ? OR p.body LIKE ?)");
    binds.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = "WHERE " + where.join(" AND ");

  const cnt = await db.prepare(
    `SELECT COUNT(*) AS n FROM forum_posts p
     JOIN forum_categories c ON c.id = p.category_id ${whereSql}`
  ).bind(...binds).first();
  const total = Number((cnt && cnt.n) || 0);

  const list = await db.prepare(
    `SELECT ${POST_FIELDS} FROM forum_posts p
     JOIN forum_categories c ON c.id = p.category_id
     ${whereSql}
     ORDER BY p.is_pinned DESC, COALESCE(p.last_reply_at, p.created_at) DESC
     LIMIT ? OFFSET ?`
  ).bind(...binds, pageSize, offset).all();

  // 一次性查出当前用户点过赞的帖子（避免逐条查询）
  let liked = new Set();
  if (me && list.results && list.results.length) {
    const ids = list.results.map((r) => r.id);
    const ph = ids.map(() => "?").join(",");
    const lk = await db.prepare(
      `SELECT post_id FROM forum_likes WHERE user_id = ? AND post_id IN (${ph})`
    ).bind(me.uid, ...ids).all();
    liked = new Set((lk.results || []).map((x) => x.post_id));
  }

  return {
    total,
    page,
    pageSize,
    posts: (list.results || []).map((r) => postRow(r, liked.has(r.id))),
  };
}

/** GET /forum/posts/:id —— 详情 + 已通过评论（不含正文以外的高频字段） */
async function forumGetPost(id, env, me, incView) {
  const db = forumDb(env);
  const row = await db.prepare(
    `SELECT ${POST_FIELDS} FROM forum_posts p
     JOIN forum_categories c ON c.id = p.category_id WHERE p.id = ?`
  ).bind(id).first();

  if (!row) throw httpError(404, "帖子不存在");

  // 待审/驳回只有作者本人和审核员以上能看
  if (row.status !== "approved") {
    const isOwner = me && me.uid === row.author_id;
    const canSee = isOwner || (me && canReviewForum(me.role));
    if (!canSee) throw httpError(404, "帖子不存在");
  }

  if (incView && row.status === "approved") {
    await db.prepare("UPDATE forum_posts SET view_count = view_count + 1 WHERE id = ?")
      .bind(id).run();
  }

  const cmts = await db.prepare(
    `SELECT id, post_id, parent_id, author_id, author_name, author_role,
            body, status, created_at
     FROM forum_comments
     WHERE post_id = ? AND (status = 'approved' OR author_id = ?)
     ORDER BY created_at ASC
     LIMIT 500`
  ).bind(id, me ? me.uid : "").all();

  let liked = false;
  if (me) {
    const lk = await db.prepare("SELECT 1 AS x FROM forum_likes WHERE post_id = ? AND user_id = ?")
      .bind(id, me.uid).first();
    liked = !!lk;
  }

  return {
    post: postRow(row, liked),
    comments: (cmts.results || []).map((c) => ({
      id: c.id,
      parentId: c.parent_id,
      authorId: c.author_id,
      authorName: c.author_name,
      authorRole: c.author_role,
      body: c.body,
      status: c.status,
      createdAt: c.created_at,
      isMine: !!(me && me.uid === c.author_id),
    })),
  };
}

/** POST /forum/posts */
async function forumCreatePost(request, env, me) {
  const db = forumDb(env);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw httpError(400, "请求体必须是 JSON 对象");

  const categoryId = Number(body.categoryId);
  if (!Number.isInteger(categoryId)) throw httpError(400, "请选择板块");

  const cat = await db.prepare(
    "SELECT id, slug, min_role FROM forum_categories WHERE id = ?"
  ).bind(categoryId).first();
  if (!cat) throw httpError(400, "板块不存在");

  // 板块可以设最低发帖角色（例如「公告」只允许编辑员以上）
  if ((FORUM_RANK[me.role] || 0) < (FORUM_RANK[cat.min_role] || 0)) {
    throw httpError(403, "你在该板块没有发帖权限");
  }

  const title = forumText(body.title, 80, "标题");
  const text = forumText(body.body, 10000, "正文");

  // 审核员以上直接发布；其他角色进待审
  const status = canReviewForum(me.role) ? "approved" : "pending";

  const r = await db.prepare(
    `INSERT INTO forum_posts
       (category_id, author_id, author_name, author_role, title, body, status, last_reply_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`
  ).bind(cat.id, me.uid, me.name, me.role, title, text, status).run();

  return json({ ok: true, id: r.meta.last_row_id, status });
}

/** POST /forum/posts/:id/comments —— parentId 非空即楼中楼（只允许一层） */
async function forumCreateComment(request, env, me, postId) {
  const db = forumDb(env);
  const post = await db.prepare(
    "SELECT id, status, is_locked FROM forum_posts WHERE id = ?"
  ).bind(postId).first();
  if (!post) throw httpError(404, "帖子不存在");
  if (post.status !== "approved") throw httpError(403, "该帖子尚未通过审核");
  if (post.is_locked) throw httpError(403, "该帖子已锁定，无法评论");

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw httpError(400, "请求体必须是 JSON 对象");
  const text = forumText(body.body, 2000, "评论");

  let parentId = null;
  if (body.parentId !== undefined && body.parentId !== null && body.parentId !== "") {
    parentId = Number(body.parentId);
    if (!Number.isInteger(parentId)) throw httpError(400, "回复目标不合法");
    const parent = await db.prepare(
      "SELECT id, parent_id, post_id FROM forum_comments WHERE id = ?"
    ).bind(parentId).first();
    if (!parent || parent.post_id !== post.id) throw httpError(400, "回复目标不存在");
    // 压平为两层：回复「回复」时，挂到它所属的一级评论上
    if (parent.parent_id) parentId = parent.parent_id;
  }

  const status = canReviewForum(me.role) ? "approved" : "pending";

  const r = await db.prepare(
    `INSERT INTO forum_comments
       (post_id, parent_id, author_id, author_name, author_role, body, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(post.id, parentId, me.uid, me.name, me.role, text, status).run();

  // 只有真正公开的评论才计入回复数与最后回复时间
  if (status === "approved") {
    await db.prepare(
      `UPDATE forum_posts
         SET reply_count = reply_count + 1,
             last_reply_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?`
    ).bind(post.id).run();
  }

  return json({ ok: true, id: r.meta.last_row_id, status });
}

/** POST /forum/posts/:id/like —— 幂等切换 */
async function forumToggleLike(env, me, postId) {
  const db = forumDb(env);
  const post = await db.prepare("SELECT id, status FROM forum_posts WHERE id = ?")
    .bind(postId).first();
  if (!post || post.status !== "approved") throw httpError(404, "帖子不存在");

  const existing = await db.prepare(
    "SELECT 1 AS x FROM forum_likes WHERE post_id = ? AND user_id = ?"
  ).bind(postId, me.uid).first();

  if (existing) {
    await db.prepare("DELETE FROM forum_likes WHERE post_id = ? AND user_id = ?")
      .bind(postId, me.uid).run();
  } else {
    // ON CONFLICT 兜底：并发双击不会插入两行
    await db.prepare(
      "INSERT INTO forum_likes (post_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING"
    ).bind(postId, me.uid).run();
  }

  const c = await db.prepare("SELECT COUNT(*) AS n FROM forum_likes WHERE post_id = ?")
    .bind(postId).first();
  return json({ ok: true, liked: !existing, likeCount: Number((c && c.n) || 0) });
}

/** POST /forum/posts/:id/moderate —— 审核 / 置顶 / 锁定 */
async function forumModerate(request, env, me, postId) {
  if (!canReviewForum(me.role)) throw httpError(403, "需要审核员及以上权限");
  const db = forumDb(env);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw httpError(400, "请求体必须是 JSON 对象");

  const post = await db.prepare("SELECT id, status FROM forum_posts WHERE id = ?")
    .bind(postId).first();
  if (!post) throw httpError(404, "帖子不存在");

  const sets = [];
  const binds = [];
  const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

  if (body.action === "approve" || body.action === "reject") {
    const status = body.action === "approve" ? "approved" : "rejected";
    sets.push("status = ?", "reviewed_by = ?", `reviewed_at = ${now}`);
    binds.push(status, me.uid);
    // 从待审转为通过时，补上「最后回复时间」，让它在列表里有合理的排序基准
    if (status === "approved" && post.status !== "approved") {
      sets.push(`last_reply_at = COALESCE(last_reply_at, ${now})`);
    }
  }
  if (typeof body.isPinned === "boolean") {
    sets.push("is_pinned = ?");
    binds.push(body.isPinned ? 1 : 0);
  }
  if (typeof body.isLocked === "boolean") {
    sets.push("is_locked = ?");
    binds.push(body.isLocked ? 1 : 0);
  }
  if (sets.length === 0) throw httpError(400, "没有可执行的审核操作");

  sets.push(`updated_at = ${now}`);
  binds.push(postId);

  await db.prepare(`UPDATE forum_posts SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...binds).run();

  return json({ ok: true });
}

/** POST /forum/comments/:id/moderate —— 评论审核 */
async function forumModerateComment(request, env, me, commentId) {
  if (!canReviewForum(me.role)) throw httpError(403, "需要审核员及以上权限");
  const db = forumDb(env);
  const body = await request.json().catch(() => null);
  const action = body && body.action;
  if (action !== "approve" && action !== "reject") throw httpError(400, "action 只能是 approve/reject");

  const c = await db.prepare(
    "SELECT id, post_id, status, parent_id FROM forum_comments WHERE id = ?"
  ).bind(commentId).first();
  if (!c) throw httpError(404, "评论不存在");
  if (c.status === "approved" && action === "approve") return json({ ok: true });

  const status = action === "approve" ? "approved" : "rejected";
  await db.prepare(
    `UPDATE forum_comments
       SET status = ?, reviewed_by = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = ?`
  ).bind(status, me.uid, commentId).run();

  // 维护帖子上的统计：仅在状态真正变化时增减
  const wasApproved = c.status === "approved";
  const nowApproved = status === "approved";
  if (!wasApproved && nowApproved) {
    await db.prepare(
      `UPDATE forum_posts
         SET reply_count = reply_count + 1,
             last_reply_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?`
    ).bind(c.post_id).run();
  } else if (wasApproved && !nowApproved) {
    await db.prepare(
      "UPDATE forum_posts SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?"
    ).bind(c.post_id).run();
  }

  return json({ ok: true });
}

/** GET /forum/pending —— 审核队列（帖子 + 评论） */
async function forumPending(env, me) {
  if (!canReviewForum(me.role)) throw httpError(403, "需要审核员及以上权限");
  const db = forumDb(env);

  const posts = await db.prepare(
    `SELECT ${POST_FIELDS} FROM forum_posts p
     JOIN forum_categories c ON c.id = p.category_id
     WHERE p.status = 'pending'
     ORDER BY p.created_at ASC LIMIT 100`
  ).all();

  const cmts = await db.prepare(
    `SELECT cm.id, cm.post_id, cm.body, cm.author_name, cm.author_role, cm.created_at,
            p.title AS post_title
     FROM forum_comments cm JOIN forum_posts p ON p.id = cm.post_id
     WHERE cm.status = 'pending'
     ORDER BY cm.created_at ASC LIMIT 100`
  ).all();

  return {
    posts: (posts.results || []).map((r) => postRow(r, false)),
    comments: (cmts.results || []).map((c) => ({
      id: c.id, postId: c.post_id, postTitle: c.post_title,
      body: c.body, authorName: c.author_name, authorRole: c.author_role,
      createdAt: c.created_at,
    })),
  };
}

/** DELETE /forum/posts/:id —— 作者删自己的待审帖；审核员以上可删任意 */
async function forumDeletePost(env, me, postId) {
  const db = forumDb(env);
  const post = await db.prepare(
    "SELECT id, author_id, status FROM forum_posts WHERE id = ?"
  ).bind(postId).first();
  if (!post) throw httpError(404, "帖子不存在");

  const isOwnerPending = post.author_id === me.uid && post.status === "pending";
  if (!canReviewForum(me.role) && !isOwnerPending) {
    throw httpError(403, "无权删除该帖子");
  }
  await db.prepare("DELETE FROM forum_posts WHERE id = ?").bind(postId).run();
  return json({ ok: true });
}

/**
 * 论坛总入口。
 * 路径：
 *   GET  /forum/categories
 *   GET  /forum/posts
 *   GET  /forum/posts/:id
 *   POST /forum/posts
 *   POST /forum/posts/:id/comments
 *   POST /forum/posts/:id/like
 *   POST /forum/posts/:id/moderate
 *   POST /forum/comments/:id/moderate
 *   GET  /forum/pending
 *   DELETE /forum/posts/:id
 */
async function forumRouter(request, env) {
  const url = new URL(request.url);
  const rest = url.pathname.slice("/forum".length).replace(/\/+$/, "");
  const method = request.method;

  // 只有需要身份的写操作才强制登录；读操作允许匿名
  const me = await forumIdentity(request, env);

  // ---- 无需登录 ----
  if (method === "GET" && rest === "/categories") {
    return json({ categories: await forumCategories(env) });
  }
  if (method === "GET" && rest === "/posts") {
    return json(await forumListPosts(url, env, me));
  }

  // 帖子详情允许匿名读取（待审内容在 forumGetPost 内部按作者/审核员判断可见性）
  let m = rest.match(/^\/posts\/(\d+)$/);
  if (m && method === "GET") {
    return json(await forumGetPost(Number(m[1]), env, me, true));
  }

  // ---- 以下都需要登录 ----
  if (!me) throw httpError(401, "需要登录");

  if (method === "GET" && rest === "/pending") {
    return json(await forumPending(env, me));
  }
  if (method === "POST" && rest === "/posts") {
    return await forumCreatePost(request, env, me);
  }

  if (m && method === "DELETE") {
    return await forumDeletePost(env, me, Number(m[1]));
  }

  m = rest.match(/^\/posts\/(\d+)\/(comments|like|moderate)$/);
  if (m && method === "POST") {
    const id = Number(m[1]);
    if (m[2] === "comments") return await forumCreateComment(request, env, me, id);
    if (m[2] === "like") return await forumToggleLike(env, me, id);
    if (m[2] === "moderate") return await forumModerate(request, env, me, id);
  }

  m = rest.match(/^\/comments\/(\d+)\/moderate$/);
  if (m && method === "POST") {
    return await forumModerateComment(request, env, me, Number(m[1]));
  }

  throw httpError(404, "未知论坛端点");
}

// ============ 通用数据代理（业务表 CRUD 全部经此）============
// 路径 /api/<table>?<rest查询> → Supabase REST /rest/v1/<table>?<rest查询>
// 读取(GET) 允许匿名（公开数据由 RLS 控制）；写操作(POST/PATCH/DELETE) 要求登录 JWT，
// 以调用者身份转发，权限由数据库 RLS 强制。所有请求只使用服务端 anon key 作为 apikey 头。
//
// 表名必须精确命中白名单，原因有两条：
//   1) /api/rpc/<fn> 是 PostgREST 的 RPC 入口，会直接调用数据库函数。本代理从不需要它，
//      但将来一旦出现 SECURITY DEFINER 函数，它就是绕过 RLS 的直通车；
//   2) /api/<table>/<子路径>、/api/../x、/api/%2e%2e/x 这类多段/穿越路径拼进上游 URL 后，
//      可能被 fetch 的 URL 解析器改写成别的端点。
const PROXY_TABLES = new Set([
  "competitions", "events", "competition_events", "participants", "attempts", "profiles",
]);

// 只允许受控端点写入的列：提交人 / 审核轨迹 / 软删除标记。
// 这些字段一旦能从通用代理改，权限链就断了：
//   改 submitted_by → 把「自审」洗成「他人提交」，绕过防自审触发器；
//   改 deleted_at    → 复活一条已被删除的成绩，或把在用的成绩标记成已删除。
const PROXY_READONLY_COLUMNS = ["submitted_by", "reviewed_by", "reviewed_at", "deleted_at", "deleted_by"];

async function apiProxy(request, env) {
  const url = new URL(request.url);
  const table = url.pathname.slice("/api/".length);
  if (!PROXY_TABLES.has(table)) throw httpError(404, "表不存在");
  const tail = table + url.search; // 含查询串，如 "competitions?select=*&order=x"
  const method = request.method;
  const authHeader = request.headers.get("Authorization");

  let userToken = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const v = await verifyCallerJwt(env, authHeader); // 校验 JWT；非法则 401
    userToken = v.token;
  }

  // 写操作必须已登录（RLS 依赖 auth.uid()）；读操作允许匿名访问公开数据
  if (method !== "GET" && !userToken) {
    throw httpError(401, "需要登录");
  }

  let body;
  if (method === "POST" || method === "PATCH") {
    body = await request.json().catch(() => null);
  }

  // 写入前的字段级校验。通用代理是 /submit-attempt 之外的第二条写入通道，
  // 不在这里堵，前面那套白名单就等于形同虚设。
  if (body && (method === "POST" || method === "PATCH")) {
    for (const row of Array.isArray(body) ? body : [body]) {
      if (!row || typeof row !== "object") continue;

      for (const col of PROXY_READONLY_COLUMNS) {
        if (col in row) throw httpError(400, `不能通过该接口修改 ${col}`);
      }

      // video_url 与 /submit-attempt 同样做协议白名单（存储型 XSS 的另一条入口）
      if (table === "attempts" && "video_url" in row && row.video_url) {
        row.video_url = sanitizeLinkUrl(row.video_url, "video_url");
      }
    }
  }

  const headers = {
    apikey: env.SUPABASE_ANON_KEY,
    "Content-Type": "application/json",
  };
  if (userToken) headers["Authorization"] = "Bearer " + userToken;
  if (body !== undefined) headers["Prefer"] = "return=representation";

  const resp = await fetch(`${env.SUPABASE_URL}/rest/v1/${tail}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  return new Response(text, {
    status: resp.status,
    headers: Object.assign({ "Content-Type": "application/json" }, corsHeaders()),
  });
}

// ============ 认证代理（/api/auth/*）============
// 前端不再引入 supabase-js、不持有任何 Supabase URL/Key。
// 登录/刷新/登出/改密码/取用户全部经此代理到 Supabase Auth（服务端用 anon key 作 apikey），
// 成功返回浏览器需要的 access_token / refresh_token，由前端自行持久化并随后续请求发回。
// 数据面（/api/*、submit/review/assign）仍以调用者 JWT 身份走 RLS，本层不改变数据权限。
async function authProxy(request, env) {
  const url = new URL(request.url);
  const action = url.pathname.slice("/api/auth/".length);
  const method = request.method;
  const body = await request.json().catch(() => null);

  // 统一转发到 Supabase Auth
  const authFetch = async (authPath, payload) => {
    const resp = await fetch(`${env.SUPABASE_URL}/auth/v1${authPath}`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    if (!resp.ok) {
      const msg = (data && (data.msg || data.error_description || data.message))
        || `认证失败(${resp.status})`;
      throw httpError(resp.status === 400 ? 401 : (resp.status || 500), msg);
    }
    return data;
  };

  if (method === "POST") {
    if (action === "login") {
      if (!body || typeof body.code !== "string" || typeof body.password !== "string") {
        throw httpError(400, "缺少 code 或 password");
      }
      const code = body.code.trim();
      if (!/^[A-Za-z0-9_]{1,32}$/.test(code)) {
        throw httpError(400, "用户ID只能包含字母/数字/下划线，最长32位");
      }
      // 登录ID → 确定的 auth email（与建号映射一致）
      const email = loginCodeToEmail(code);
      // 用户ID 常常是 U00000001 这种全大写样式，而库里的 email 可能是小写——大小写不该决定能否登录。
      // 因此先按输入原样试一次（历史账号的 email 可能就是含大写建的），
      // 只在「凭据类失败(401) 且输入含大写」时，再用全小写重试一次，不改变成功路径的行为。
      let data;
      try {
        data = await authFetch("/token?grant_type=password", {
          email, password: body.password,
        });
      } catch (e) {
        const lower = code.toLowerCase();
        if (!e || e.httpStatus !== 401 || lower === code) throw zhAuthError(e);
        try {
          data = await authFetch("/token?grant_type=password", {
            email: loginCodeToEmail(lower), password: body.password,
          });
        } catch (e2) {
          throw zhAuthError(e2);
        }
      }
      return json({ ok: true, ...data });
    }
    if (action === "refresh") {
      if (!body || typeof body.refresh_token !== "string") throw httpError(400, "缺少 refresh_token");
      // 前端 session.ensureFresh() 会拿这条错误决定是否清空本地会话，
      // 换成中文后，用户看到的是「登录状态已失效，请重新登录」而不是 "Invalid Refresh Token"。
      let data;
      try {
        data = await authFetch("/token?grant_type=refresh_token", { refresh_token: body.refresh_token });
      } catch (e) {
        throw zhAuthError(e);
      }
      return json({ ok: true, ...data });
    }
    if (action === "logout") {
      // 使当前 refresh_token 失效（可传 refresh_token 字段）
      if (body && body.refresh_token) {
        await authFetch("/logout", { refresh_token: body.refresh_token });
      }
      return json({ ok: true });
    }
    if (action === "password") {
      // 改密码：需要登录态（access_token 在 Authorization）
      const authHeader = request.headers.get("Authorization");
      if (!authHeader || !authHeader.startsWith("Bearer ")) throw httpError(401, "未登录");
      if (!body || typeof body.new_password !== "string" || body.new_password.length < 6) {
        throw httpError(400, "新密码至少6位");
      }
      const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        method: "PUT",
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ password: body.new_password }),
      });
      const text = await resp.text();
      if (!resp.ok) {
        let d = null; try { d = JSON.parse(text); } catch (_) {}
        const msg = (d && (d.msg || d.message)) || `修改密码失败(${resp.status})`;
        throw httpError(resp.status, msg);
      }
      return json({ ok: true });
    }
  }

  if (action === "user" && method === "GET") {
    // 用 access_token 换当前用户身份
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) throw httpError(401, "未登录");
    const resp = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authHeader },
    });
    const text = await resp.text();
    if (!resp.ok) throw httpError(401, "身份验证失败");
    const user = JSON.parse(text);
    return json(user);
  }

  throw httpError(404, "未知认证端点");
}

// ============ 主入口：路由 ============
export default {
  async fetch(request, env) {
    // 处理 CORS 预检
    // 204 不得带响应体（fetch 规范），否则 Workers 运行时抛 TypeError → 1101/500，
    // 预检失败会让浏览器把所有跨域请求报成 Failed to fetch。
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");

    try {
      // 认证代理：/api/auth/<action>（login/refresh/logout/user/password）
      if (path.startsWith("/api/auth/")) return await authProxy(request, env);
      // 通用数据代理：所有业务表 CRUD 经此转发到 PostgREST（RLS 在库层强制）
      if (path.startsWith("/api/")) return await apiProxy(request, env);
      // 论坛：帖子与评论存 Cloudflare D1，权限判断在 forumRouter 内完成
      if (path === "/forum" || path.startsWith("/forum/")) return await forumRouter(request, env);

      switch (path) {
        case "/submit-attempt": return await submitAttempt(request, env);
        case "/review-attempt": return await reviewAttempt(request, env);
        case "/attempts/moderate": return await moderateAttempt(request, env);
        case "/attempts/recycle":  return await listRecycle(request, env);
        case "/assign-role":    return await assignRole(request, env);
        case "/admin-create-user": return await adminCreateUser(request, env);
        default: return json({ error: "未知端点" }, 404);
      }
    } catch (e) {
      return errorBody(e);
    }
  },
};

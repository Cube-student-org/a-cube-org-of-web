# xssz 魔方非官方组织 · 官网

一个初中魔方社团的官网。**官网是主体**，比赛成绩只是其中一页。

- 线上地址：<https://cube-student-org.github.io/a-cube-org-of-web/>
- 后端入口：<https://a-cube-org-of-web.pages.dev>（Cloudflare Pages 高级模式）
- 组织章程仓库：<https://github.com/Cube-student-org/unofficial_middle_school_rubiks_cube-org->

## 这个站点要干什么

| 面向谁 | 看到什么 |
|---|---|
| 任何访客（不登录） | 组织是谁、当前状态、机构架构、章程与 4 份细则的目录与全文、赛事记录、公开成绩 |
| 组织成员（登录后） | 多出一个「管理台」入口，按角色显示可用功能 |

成绩管理的权限、审核流、数据库策略是已有的完整体系（见 `设计文档.md`），
官网只是把这套能力里**该公开的部分**公开出来，把该锁的部分继续锁在登录之后。

## 技术栈

原生 HTML / CSS / JavaScript，**无框架、无构建、无第三方依赖**。

- 公开站刻意不引任何外部 CDN（字体用系统字体栈、图标用内联 SVG），
  因为官网最不该"因为某个 CDN 在国内慢或失效就显示不出来"。
- 多页静态站，导航与页脚在每个 HTML 里写全，不用 JS 注入——
  这样 JS 挂掉或爬虫不执行 JS 时依然能用。代价见 `网站维护说明.md` 第三节。

## 目录

```
*.html              9 个页面（首页/关于/章程/赛事/成绩/论坛/帖子/登录/管理台）
css/style.css       设计令牌 + 全站样式
js/config.js        后端地址与调用封装
js/session.js       登录会话持久化
js/api.js           数据访问（对齐 supabase-js 语法）
js/auth.js          登录登出与角色显隐
js/ui.js            转义 / 提示 / 按钮守卫 / 三态渲染
js/content.js       ★ 组织内容数据（改文案先看这里）
js/site.js          导航、页脚、架构图等共用渲染
js/md.js            迷你 Markdown 渲染器（章程正文用，零依赖）
js/forum.js         论坛公共层（接口封装 / 时间格式 / 状态标签）
js/console-*.js     管理台各功能区（数据 / 成绩 / 用户 / 帖审核 / 回收站）
js/page-*.js        各页面逻辑
js/consent.js       首次访问的访问须知门禁
js/captcha.js       登录页本地验证码（Canvas，非安全边界）
data/charter/       ★ 章程与 4 份细则正文，分 plain/ 与 strict/ 两版
```

`data/charter/` 下的文件与组织仓库里的规范性文件**逐字一致**，未作改写：

```
data/charter/plain/00-临时章程.md              主章程（通俗版）
data/charter/plain/01-特殊身份临时细则.md
data/charter/plain/02-历史管理委员会临时细则.md
data/charter/plain/03-运营委员会临时细则.md
data/charter/plain/04-事项分类细则.md
data/charter/strict/                            同上五份，严谨版
```

仓库改了章程，就把新导出的 .md 覆盖过来；新增或删除文件时才需要改
`js/content.js` 的 `CHARTER.files`。

## 本地预览

```bash
python -m http.server 8765
# 打开 http://127.0.0.1:8765/
```

不要直接双击 HTML 文件——章程页要 fetch `data/charter/` 下的 .md，
本地文件协议（file://）会被浏览器拦住。

## 文档

| 文档 | 内容 |
|---|---|
| `设计文档.md` | 系统全貌：架构、权限体系、数据模型、部署与运维 |
| `网站维护说明.md` | **给运营委员会**：改文案、加栏目、放章程全文、故障速查 |
| `cf-pages/README.md` | 后端部署（改后端才需要看） |
| `权限系统说明.md` | 五级角色与权限矩阵 |

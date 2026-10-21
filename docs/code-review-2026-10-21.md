# nywOJ 代码审查报告

> **2026-10-21 第一批已修复**（见文末「修复记录」）：兜底密钥 fail-fast、`receiveTask` 逐机鉴权、
> 真实客户端 IP、`submission.code` → `MEDIUMTEXT`、分页上下限。下文保留审查时的原始判断，
> 未标注的条目仍未处理。

- 审查时间：2026-10-21
- 基线：`next` @ `c5bc4b28`（领先 `origin/next` 10 个提交）；工作区另有 5 个未提交文件（`server/app.js`、`web/src/App.vue`、`ProblemStatement.vue`、`submissionList.vue`、`theme.css`，以及删除的 `Archive.zip`）
- 范围：`server/`（31.2k 行 JS）、`web/src/`（39.1k 行）、`sandbox/crates/`（4.5k 行 Rust）、`deploy/`、`docs/`、CI 与测试
- 方法：逐模块通读 + 关键路径实测（本地 MariaDB 11.8 上跑了 SQL 边界与 token 伪造实验）

---

## 0. 总体评价

这是一个**工程完成度明显高于同规模个人项目**的 OJ：评测流水线用声明式 `judgeProfile` 统一了 7 种题型；比赛系统做到了「赛制 = 配置 + 事件回放榜单」，五种赛制、封榜、滚榜、CF hack、组队、作业、虚拟参赛共用一套归约器；Rust 沙箱把 namespaces / cgroup v2 / seccomp / rlimit / pivot_root 都用上了，并带失败降级；RBAC 有目录、角色、组、资源级作用域和 deny 优先级；文档（`docs/` 9 篇）与代码基本对得上。

但**安全边界的收尾、评测任务的可靠性、以及新旧 API 双轨**这三块欠账已经积累到会出事的地步，其中密钥泄露与签名密钥兜底属于「今天就该处理」的级别。

**一句话结论**：业务架构值得保留，接下来应把主要精力放在「密钥与鉴权收尾 → 评测队列可靠性 → 双轨 API 收敛」三件事上，而不是继续加功能。

---

## 1. 立即处理（P0）

### 1.1 生产凭据泄露在公开仓库历史里 —— 最高优先级

- 仓库 `github.com/Baymin-ty/nywOJ` 是 **public**。
- 提交 `ff8f4b0c` / `bde56b32` / `eb70f550` 等历史版本里存有 `server/config.json`，**当前生产使用的 163 SMTP 授权码原样在内**（与本地 `server/config.json` 中 `EMAIL.password` 完全一致），DB 口令亦为历史值。
- 这些提交至今仍是 `origin/next` / `origin/main` 的祖先（`git merge-base --is-ancestor` 已验证），即任何人 clone 即可拿到。
- 影响：攻击者可登录 `nywojservice@163.com` 发信 —— 冒充学校域名的验证码邮件、找回密码钓鱼，并可能触发邮件服务商风控封号；DB 口令若在生产沿用，则是数据库直连。

**处置**：立即修改 163 授权码与数据库口令（改完再谈清理历史）；随后用 `git filter-repo` 重写历史并从 GitHub 强制推送，或改用新仓库。代码侧已有 `config.example.json` + `.gitignore`，漏的是历史，不是现在的规则。

### 1.2 两个「硬编码兜底密钥」等于没有密钥

| 位置 | 兜底值 | 后果 |
|---|---|---|
| `server/storage.js:16-21` | `'nywoj-local-storage-signing-secret'` | **测试数据 / 标准答案可被任何登录或匿名用户拖走**（见下） |
| `server/sessionSecret.js:5` | `'114514-nywOJ-1919810'` | 可离线伪造任意 express-session cookie，直接以 uid=1 登录 |

关键点：本地 `server/config.json` **根本没有 `STORAGE` 和 `SESSION.secret` 字段**（只有 `DB/EMAIL/SESSION.expire/JUDGE.LLM/SECURITY`），示例文件里那两项也只是占位符。也就是说只要生产配置同样没补，这两个兜底就是生效状态。

我已在本机**端到端复现**（起服务 + 伪造 token + 走真实 HTTP）：

```
# 1) 匿名拿公开题的测试点清单（getProblem 在白名单里，testData:true 无需登录）
POST /api/problem/getProblem {"pid":1,"testData":true}
=> {"testData":[{"filename":"1.in",...},{"filename":"1.out","size":8}, ...]}

# 2) 用兜底密钥伪造 downloadProblemFile token
node -e "const s=require('./storage');process.stdout.write(s.signToken({action:'downloadProblemFile',pid:1,type:'testdata',filename:'1.out',uid:0}))"

# 3) 匿名下载标准答案
GET /api/problem/signedDownloadProblemFile?token=<forged>
=> 200, 8 bytes, 内容为 "1805296"（正是 1.out 的答案）
```

`server/app.js:109` 把 `signedDownloadProblemFile` 放进了未登录白名单，`publicApi.js:1271` 只校验 token 里的字段，不回头检查 `problemAuth`。也就是说：**任何人都能拿到任意公开题（甚至私有题，只要 pid 猜得到）的全部标准答案**。

**处置**：两个兜底值都改成「缺失即启动失败」（`throw` 比 `console.warn` 合适），并在 `config.example.json` 与 `docs/ops-maintenance.md` 升级清单里显式列为必填；生产配置补随机值后强制重启。

### 1.3 远程评测机入口没有任何真实鉴权

`POST /api/judge/receiveTask` 在未登录白名单中（`server/app.js:118`），handler（`server/api/judge/core.js:292-298`）：

```js
const requiredKey = conf.JUDGE.CLIENT_KEY || conf.JUDGE.KEY || '';
if (requiredKey && req.body.clientKey !== requiredKey) return fail(...)
```

- 默认配置 `JUDGE.CLIENT_KEY` 为空 → **不校验**；
- 后台「评测机」表里逐机的 `clientKey`（`clientRegistry.js:119`）**从头到尾没被 `receiveTask` 用过**；
- `allowedHosts` 只存不校验（全仓仅 `admin.js:37-50` 写入）。

只要 `JUDGE.ALLOW_REMOTE_SANDBOX_CLIENTS=true`（接远程评测机时的必开项），任何人都能向该机灌任务。若反向代理把 1234 暴露出去，攻击面更大。

**处置**：`receiveTask` 改为用 `judgeClients.getByKey(clientKey)` 查表 + `enabled` + `lastSeenAt` 新鲜度校验，并从白名单移除（改为「评测机用自己的 key 走一次鉴权」）；`allowedHosts` 用 `req.ip` 做二次校验。

### 1.4 IP 可伪造，按 IP 的限流形同虚设

`server/app.js:46-54` 取 `X-Forwarded-For` 的**第一段**作为客户端 IP 并写进 `req.session.ip`；但 nginx 用的是 `$proxy_add_x_forwarded_for`（`deploy/upgrade/nginx-nywoj.conf:22,37,50`），即「客户端自带 XFF + 真实地址」追加，第一段完全由客户端控制。于是：

- `rateLimit('login', by:'ip')`（`router.js:9`）可被随意绕过 —— 换 XFF 就是新桶；
- `user.js:230-243` 的验证码 30s 限频（`checkRateLimit`）、`user.js:249` 的失败退避 key 同理；
- 审计日志（`static.recordEvent`）里的 IP / 归属地全部可伪造。

**处置**：Express 侧信任「反代追加的最后一跳」（`app.set('trust proxy', 1)` + 取 XFF 最后一段，或用 `X-Real-IP` 并让 nginx 直接覆盖 `X-Forwarded-For $remote_addr`）。

### 1.5 提交表 `code` 列只有 64KB，接口却允许 100KB

`submission.code` 是 `TEXT`（`schema.sql:498`，线上库实测 `column_type=text`），但 `submit`/`submitMulti`/`contest.submit` 都按 `code.length > 1024*100` 校验（`judge/core.js:336`、`core.js:387`、`contest/contest.js:427`）。

本地实测：插入 70,000 字符 → `ER_DATA_TOO_LONG: Data too long for column 'code'`。而 `db/util.js:11` 的全局错误处理会把 **`sqlMessage` 原样返回给客户端**（202 状态码）。结果是「60~100KB 的大代码」这件完全正常的事会变成一次失败 + 一条英文 SQL 错误。

顺带：校验用的是 `code.length`（UTF-16 码元），中文注释多的代码按字节早已超限。

**处置**：`ALTER TABLE submission MODIFY code MEDIUMTEXT`（幂等 `add_*.sql`），并把长度校验统一到 `Buffer.byteLength`。

### 1.6 停用/绕过 Referer 检查的改动还在工作区

`server/app.js:23`：`// app.use(refererCheck(...))` 是**未提交的本地改动**（`git diff` 可见）。这个中间件本身只防最朴素的 CSRF，但一旦线上是开着而本地关着，就会出现「本地一切正常、线上 403」的老坑（`docs/ops-maintenance.md:177` 记录过一次）。提交前务必确认这是有意的，并在文档里写明现在的 CSRF 策略。

---

## 2. 评测子系统：可靠性是最大短板

架构本身是好的（`docs/judge-pipeline.md` 与实现基本一致）。问题集中在**任务生命周期**：

| # | 问题 | 位置 | 后果 |
|---|---|---|---|
| 2.1 | 队列是 `async.queue` + `fork`，**没有 `worker.on('exit')`、没有超时** | `judge/core.js:117-138` | worker 崩溃/挂死 → `callback` 永不调用 → 4 个并发槽逐个泄漏，槽满后**全站停判**，提交永远 Pending |
| 2.2 | 无持久队列、**无启动补偿扫描** | 全仓无对 `judgeResult IN (0,1,2)` 的重放逻辑 | 后端重启 / 分发异常时在途提交永久悬挂（管理端只能靠 `admin.js:403` 的统计看到数字） |
| 2.3 | `cancelSubmission` 只改库，**不通知 worker** | `judge/core.js:911-925` | 被「取消」的提交仍会写回结果；与 2.2 叠加，取消后无法重新入队 |
| 2.4 | 重测同一 sid 时旧 worker 与新 worker 并发写 | `core.js:271-277` | `submission` / `submissionDetail` 脏数据（旧结果可能覆盖新结果） |
| 2.5 | 分发是**轮询**（`targets[++taskId % n]`），不看心跳与队列深度 | `core.js:180-181` | 一台慢机拖垮整体吞吐；失败回落本地，但回落前的重复分发无幂等保护 |
| 2.6 | sandbox axios **无 timeout** | `api.rs`/`sandbox.js` 均无默认超时 | 沙箱卡死时 4 个槽一起阻塞 |
| 2.7 | `artifactCache` / `checkerCache` 的 `mutate` 是读-改-写，无锁 | `artifactCache.js:30-35`、`checkerCache.js:44-49` | 4 个 worker 并发时互相覆盖，缓存丢条目（可自愈，但会反复重编译） |
| 2.8 | `worker.js` 与 `ideProfileRun.js` 各有一份 ~200 行解释器（`parseChecker / runProduct / pipeGroup / compareDefault`） | `ideProfileRun.js:84-114,462` | 语义已分叉：IDE 版 `submit.answer` 解析成 `case.answer`，且只认 `checker.cpp`，不支持 `asset:<name>` |

另有一处**指令注入面**：`validateCommand` 只白名单校验编译命令，`runArgs`/`pipeGroup` 成员是任意字符串数组（`judgeProfile.js:561`）。出题人可写 `sh -c ...`（沙箱内仍受限，但能读同请求的其他输入文件，削弱 checker 隔离）—— 属于「出题人之间」的信任边界，建议在体检里加提示。

**建议的最小改造**：任务表化（`submission` 加 `judgeAttempt` + `claimedAt`）+ 每 30s 扫描超时任务重新入队；`fork` 后挂 `exit` 与 `setTimeout`；`cancel` 写 `cancelRequested` 并由 worker 在 case 间检查。这三件事能把「全站停判」的概率降到接近 0。

---

## 3. 数据层

- **运行时建表 96 处、运行时 ALTER 76 处**（`grep CREATE TABLE IF NOT EXISTS`），散落在 `core/publicApi/ai/personal/notification/groupSchema/...`。迁移清单（`deploy/upgrade/cloud-upgrade.sh:270-278`）靠手工追加，漏一个就是 schema 漂移。
- **缺索引**（线上库实测）：
  - `contestPlayer` 只有 `PRIMARY(id)` —— 无 `(cid,uid)` 唯一键。`contestReg`（`contest.js:248-257`）的唯一防线是 `caps.canRegister`（它依赖 `resolveView` 读到的 `isReged`），两个并发请求可以同时通过再由两条裸 `INSERT` 落库；`playerCnt`、名单、榜单都会受影响。
  - `submissionDetail` 只有 `PRIMARY(id)` —— 但所有查询都是 `WHERE sid=?`（`core.js:289`），每次看提交详情都是全表扫。
  - `userAudit` 仅 `PRIMARY`，管理端按 uid/时间查询（`admin.js:275`）同样无索引。
- `submission.code TEXT` 见 1.5；`problem.description` 是 `TEXT`（64KB）但 AI 侧允许 512KB 题面（`ai.js:27`），长题面会撞同样的墙。
- `problemLocale` / `problemCompatMeta` 表与多语言字段已在库里，但业务只有单语言，属于**死结构**，增加了双线读写的心智负担。
- 事务覆盖率偏低：`db.query` 593 次 vs `db.tx` 37 次，多语句业务（建队、转正、导入）中有几处仍然「先查后写」。

---

## 4. 比赛子系统

设计（`docs/contest-system.md`）与实现高度一致，事件回放引擎（`standings.js`）是仓库里最漂亮的一段代码：五赛制归约、封榜掩码、VP 合榜缓存、滚榜一次性出 `sealed/final/pendingCells` 都在服务端算完。问题集中在边角：

- `getPlayerList` 只要求登录、**没有任何比赛级鉴权**（`contest.js:238-247`），任何登录用户都能枚举任意（含私有）比赛的选手名单；同文件的 `getContestInfo` 做了 `caps.canEnter` 检查，这里漏了。
- `removePlayer` 直接删行，不检查该选手是否已有提交（`contest.js:225-236`）；`cancelContestReg` 反而做了这个检查（`:272`）。
- `joinTeam` 的人数上限检查在事务外（`teams.js:119-125`），并发可超员；`contestPlayer` 无唯一键使问题放大。
- `updateProblemList` 重建题目后**没有 `invalidateStandings`**（`contest.js:407-416`），旧 `pid→idx` 映射最长残留 120s（缓存 TTL）。
- `loadContext` 与 `invalidateStandings` 之间没有版本号：加载途中失效仍会写回脏快照（`standings.js:51-56`）。
- `contestFinalStandings` 只写不读（`standings.js:741-753`），是无人消费的死表。
- `getRankAt` 的 `pageSize` 无上限（`util.js:21` 只做 `parseInt`），配合时间轴滑块可以要求全量榜单。
- `advanceSystestPhase` 在 `getContestInfo` 这个 GET 语义接口里写库（`contest.js:174`）。
- `rating.js` 1896 行，`elo-rank-v1` 用名次而非比分差（`:424-436`），可解释性一般；`GET_LOCK`（`:190-217`）隐含单实例假设。

---

## 5. 题目 / AI 子系统

**双轨 API 是最大的技术债**：`problem/core.js`（站内业务面，1641 行）与 `problem/publicApi.js`（Hydro 风格兼容层，1282 行）并行存在：

- 两条线**都有 `createProblem`**，权限模型不同（`core.js:556` 用 `requirePermission('problem.create')`，`publicApi.js:616` 用 `canCreateProblem` 且默认「人人可建题」偏好）；
- 两条线各有一份 `saveSamples`、各有一套「可管理」判定（`publicApi.js:388` 认 owner + 站点偏好，`core.js:44` 认 `manage.self`）；
- `description` 在两线之间做「JSON 分段 ↔ Markdown」互转（`publicApi.js:251-275`），有格式丢失风险；
- **题型枚举冲突**：`publicApi.js:1155` 把 Interaction 映射成 `1`，而 `db/format.js:23` 里 `1` 是 SPJ；
- 前端仍混用：`problemList.vue:338` 走兼容线建题，`problemCreateRedirect.vue:22` 也是。

**AI 出题模块**（`ai.js` 2394 行）工程质量出乎意料地好：三层校验（JSON 容错 → 白名单归一 → 真实编译试跑 + 最多 2 轮回喂）、SSE 流式 + 断线轮询、截断如实上报（最近两个提交就是在收这个尾）。问题在于**资源治理缺位**：

- `/api/problem/ai/*` 全部**无限流**（`router.js:171-187`），而 `customRun`/`submit` 都有；
- `aiJobs` 里 `job.raw` 全量累积无上限，且 `job.req` 常驻内存（`ai.js:1773,1864`）—— 长任务多用户时是内存与连接对象泄漏；
- `listModels` 直接请求用户填的 `baseUrl`（`ai.js:1099`），`normalizeBaseUrl` 只校验协议（`:168-178`）→ **SSRF**（可打内网 127.0.0.1:1234 / 5050 / 3306）；
- 用户 API Key 明文存 `userLlmConfig.apiKey`（`:92`），接口回显只给 mask，可接受，但 DB 备份泄露即全量泄露。

**个人题库 + 入库审核**是全仓设计最干净的部分（`scope=0/1` 单一出处 `scope.js`、`pendingFlag` 唯一约束兜并发、转正原地改 scope、审核人只看字段不看质量）。唯一要留意的是审核通过默认 `publish=true` 且顺手把历史提交设为公开（`personal.js:334,374`），一次误点即全站可见。

**上传/打包边界扎实**：`validateZip` 拒 `../`、绝对路径、重复项、符号链接并限制解压总量（`upload.js:55-95`），`storage.normalizeKey` 二次兜底，数据替换有备份→rename→回滚（`upload.js:375-410`）。`caseUpload` 的 multer 本身**没设 `fileSize`**（`upload.js:104-119`），仅靠解压后总量兜底 —— 攻击者可以先传一个 10GB 的「假 zip」。

---

## 6. 鉴权与会话

RBAC 模型本身没问题（`permissions.js` / `policy.js` / `middleware.js`）：目录声明式、启动同步、60s 进程缓存 + 变更显式失效、deny 优先、`canScoped` 区分「全局授予」与「资源级授予」（个人题库靠它挡住出题人角色自带的全局 `view.any`）。逐条验证过 `problemAuth`（`core.js:44-62`）与提交列表的可见性条件（`judge/core.js:439-491`），逻辑正确且注释诚实。

落地方式的问题：

1. **两层鉴权不一致**：`requirePermission` 只在 `router.js` 用了 2 次，其余全靠 handler 内部 `req.can(...)`（87 处）和 `problemAuth`；`app.js` 的「未登录白名单」又是**38 条手写 `req.url` 条件**。结果：一个端点是否受保护，取决于三处代码里有没有一处写了检查。`auth/endpoints.js` 的「权限 → 端点」反查表因此只覆盖 34 个端点、12 个 key，远小于实际的 282 条路由 —— 权限管理中心里展示的映射是不全的。
2. **登录不轮换 session id**（`user.js:271-292` 直接写 `req.session.uid`），无 session fixation 防护；cookie 未显式 `sameSite`/`secure`（`app.js:27-33`），`resave:true, saveUninitialized:true` 让每个匿名访问都落库一行 session（本地已有 104 行）。
3. **每请求一次 `UPDATE userSession`**（`app.js:65`），高并发下是写放大热点。
4. `202` 当错误码（`util.js:11,15`）并回传 `sqlMessage` —— 既是信息泄露，也让前端必须到处写 `status !== 200`（实测 21 处）。
5. `getUserDetail` 等公开接口通过 `publicEmail` 控制邮箱外泄（`profile.js:219`），逻辑正确；但 `getUserInfo` 直接回传 `email` 与 `ip`（`user.js:428-429`）—— 本人可见，可接受。

---

## 7. 前端

组织方式停留在 Vue 2 时代：Options API、单文件路由（698 行 / 103 条 path，其中 33 条是旧 URL 重定向）、24 行的 Vuex（26 处直接改 `state.*`，绕过 mutation）。

| 问题 | 证据 | 影响 |
|---|---|---|
| 无统一请求层 | 67 个文件直接 `import axios`，279 处调用；只有 `main.js:37-46` 一个 429 拦截器 | 385 处 `res.status === 200` 手写判断、108 处 `catch` 各写各的，超时无提示 |
| 首屏过重 | `indexPage.vue:446` 静态引 `rabbitClickData.vue` → `chart/myChart.js:1` `import * as echarts` | 首页即拉全量 ECharts；首屏 3 chunk gzip ≈ 820KB（`vendors` 里还有 xterm、KaTeX、Sortable） |
| 注册表单响应式缺失 | `userReg.vue:60-64` 的 `userInfo` 只有 `name/pwd/rePwd`，模板却 `v-model="userInfo.email"` 与 `userInfo.verifyCode`；`el-form-item` 的 `prop` 全写错（`:14,21,24,31`） | 非响应式新增属性，校验/清空/错误反馈都不可靠；全仓 18 个 `el-form` 无一个 `:rules` |
| 路由守卫静默失败 | 无权限时 `next(false)`（`router.js:650`） | 用户点了没反应，无提示 |
| 公开路由两份白名单 | `router.js:658-690` 手写 30 行路径条件；服务端 `app.js:73-119` 又一份 | 新增公开页必须同改两处，极易漏（历史上就漏过 signed 端点） |
| 巨型组件 | `permissionCenter.vue` 2570、`problemAiAssistant.vue` 2496、`submissionView.vue` 1939、`onlineIde.vue` 1766、`judgeProfileDesigner.vue` 1677 | 可维护性差，改动风险高 |
| 重复逻辑 | `formatTime` ×2、`getAvatarAddress` ×3、`getLangs` 兜底 ×4（`App.vue:39` 之外） | 行为不一致 |
| 其他 | `App.vue:33` 用 `fullPath` 作 `router-view` key（每个 query 变化都整页重挂）；`pasteList.vue:101` 用 `history.replaceState` 绕过 vue-router；新建讨论/粘贴先写库再跳编辑（`discussionList.vue:237`），取消即留垃圾数据 | — |

正面：markdown 全部走 `v-md-preview` 的 XSS 白名单，**全仓 0 处 `v-html`**；Monaco 动态 import + 裁剪 feature；`vue.config.js:36-84` 的 splitChunks 分组合理。

---

## 8. 沙箱（Rust）

`docs/rust-sandbox-deploy.md` + 代码核对，隔离原语是齐的：PID/NS/NET/IPC/UTS + 可选 user ns，`pivot_root` 到 tmpfs 新根，cgroup v2（memory.max / swap.max=0 / pids.max / cpu.stat / cgroup.kill），rlimit（CORE/CPU/STACK/FSIZE/NOFILE，AS 可选），seccomp 黑名单 32 项 + `clone` ns 标志过滤 + `clone3→ENOSYS`，降级路径明确。

风险：

- **容器以 `--privileged --security-opt seccomp=unconfined --security-opt apparmor=unconfined` 运行**（`deploy/rust-sandbox/build.sh:65-67`）。沙箱内 seccomp 是自建的，容器级那层等于全开；一旦内核面被击穿即为宿主 root。这是部署形态的取舍，但应在文档里写明「该容器等同于宿主特权，必须独占机器」。
- `/api/run` **无全局并发/准入**（`api.rs:30-32` 只有单请求上限 64 命令 / 256 管道）。Node 侧 judge 4 + customRun 2 + profileRun 2 + IDE WS 24 可同时压沙箱，互不共享额度。
- 教学接口 `/api/submit`（`job.rs:82-107`）允许请求体直接关掉 `use_namespaces / use_cgroup / seccomp`，而该服务**无鉴权且 CORS permissive**（`main.rs:95-110`）。生产上 5050 只绑 127.0.0.1 还算安全，但教学 Compose 默认 1145 对外时要注意。
- `Jobs` HashMap 永不回收（`job.rs:53-65`）；`axum::serve(...).await` 无 graceful shutdown（`main.rs:116`）；`/api/file/:id` 无鉴权可删缓存。
- `/api/version` 的安全能力是硬编码自述（`api.rs:219-238`），不是实测。

---

## 9. 测试、CI 与仓库卫生

- logic 层 12 个脚本（`server/test/manifest.js:9-22`）质量不错，`auth/test.js` 1758 行、`contest_standings` 覆盖五赛制归约；CI 只跑 logic + `npm run build`（`.github/workflows/ci.yml`）。
- **e2e 不进 CI**（需活沙箱 / LLM key）可以理解，但 `judge_types.js` 实际只验 C++ 传统题 AC/WA/RE，manifest 里写的却是「六题型」，`docs/testing.md:15-28` 的脚本表也已过期（只列 5 个 logic 脚本）。
- **Rust 侧零单元测试**（`#[test]` 计数 0）；`sandbox/scripts/security-smoke.mjs` 等四套安全探针只在文档里手跑，没进任何清单。
- 前端无单测；`npm run lint` 脚本存在但 CI 不跑。
- 仓库：`.git` 99MB，主因是 `Archive.zip` 60.6MB（已从 HEAD 删除但仍在历史里）与 3.4MB 的 `web/dist.zip`；`web/dist/js/` 里躺着 7 个 `app.*.js` 历史产物（dist 已被 ignore，属于本地残留）。
- 工作区还有未提交的 UI 打磨（`ProblemStatement.vue` 的排版重写、`theme.css` 按钮组修复）—— 这些是好的改动，别丢。

---

## 10. 建议的处理顺序

**第一批（今天，半天内）**

1. 更换 163 授权码 + 数据库口令；`git filter-repo` 清理历史（或换仓库）。
2. `storage.js` / `sessionSecret.js` 去掉兜底，缺失即 `throw`；生产 `config.json` 补 `STORAGE.SIGN_SECRET`、`SESSION.secret`。
3. `receiveTask` 改用逐机 `clientKey` 查表 + 从匿名白名单移除。
4. `app.set('trust proxy', 1)` 并改取真实 IP。
5. `ALTER TABLE submission MODIFY code MEDIUMTEXT` + 长度校验改字节。

**第二批（本周）**

6. 评测可靠性三件套：worker `exit`/超时、任务持久化 + 启动补偿、`cancel` 语义。
7. `contestPlayer(cid,uid)` 唯一键、`submissionDetail(sid)`、`userAudit(uid,time)` 索引。
8. `getPlayerList` 加 `canEnter` 级鉴权；`removePlayer` 加提交检查。
9. `/api/problem/ai/*` 接 `rateLimit`；`normalizeBaseUrl` 加内网地址黑名单。
10. 前端：把 `userReg.vue` 的 `email/verifyCode` 补进 `data()`；修 `prop` 名。

**第三批（规划）**

11. 双轨 API 收敛：以 `core.js` 为准，`publicApi.js` 只保留真正被前端调用的 3 个端点（`createProblem / queryProblemSet / getProblem`），其余下线或转发；同时修 `type` 枚举冲突。
12. 把「未登录白名单 + handler 内 `req.can`」收敛成路由级 `requirePermission`（或统一声明式表），让 `auth/endpoints.js` 的映射变成真值。
13. 前端引入统一请求层（`axios.create` + 错误拦截 + `?` 参数规范化），逐步替换 279 处裸调用；ECharts 改按需。
14. e2e 与 sandbox 安全探针进夜间 CI（可用容器起沙箱）；补 Rust 单测。
15. 文档同步：`docs/testing.md` 脚本表、`judge_types` 覆盖描述、`ops-maintenance` 把「容器特权」与「密钥必填」写进升级清单。

---

## 11. 补充：逐文件扫出来的「明显问题」清单

上一轮按子系统读；这一轮专门找小但确凿的坑，按「影响 × 确定性」排序。每条都给了可复核的位置。

### 11.1 后端可被直接利用的

| # | 问题 | 位置 | 说明 |
|---|---|---|---|
| A1 | **分页参数无任何上限/下限** | `server/db/util.js:18-23` | `pageSize` 直接取自请求体：传 `1000000` 就返回整表；传 `-5` 会拼出 `LIMIT -5` → MariaDB `ER_PARSE_ERROR`，再被全局错误处理把 `sqlMessage` 原样吐给客户端。**已在本地起服务用 curl 匿名复现**：`{"pageSize":-5}` → `{"message":"You have an error in your SQL syntax ... near '-5'"}`；`{"pageSize":1000000}` → 一次返回全部 221 条。匿名可用的 `/api/judge/getSubmissionList`（在白名单）与 `/api/contest/getRankAt` 都走这个函数。 |
| A2 | **`uncaughtException` 只记日志不退出** | `server/app.js:165-168` | 进程已经处于未知状态却继续服务；配合 `handler()` 把异常吞成 202，故障会以「接口偶尔返回奇怪 message」的形式长期潜伏。`unhandledRejection`（`:158`）同样只记不处理。Node 官方建议这里是 `exit(1)` 交给 systemd 拉起。 |
| A3 | **Node 监听在全部网卡** | `server/app.js:180` | `app.listen(1234)` 不传 host，Node 默认绑 `::`（本机实验确认默认地址为 `::`）。文档写的是「127.0.0.1:1234」（`docs/ops-maintenance.md:11`）。若机器有公网/校园网 IP 且无防火墙，1234 直接暴露，绕过 nginx 的 `client_max_body_size` 与 TLS；再叠加 1.4 的 XFF 伪造，IP 限流完全失效。改成 `app.listen(1234, '127.0.0.1')`。 |
| A4 | **个人题库提交泄漏到公开主页统计** | `server/api/account/user.js:604-625` | `getUserPublicInfo` 里「热力图」「结果分布」两条 SQL 没有 `p.scope=0` 过滤，只有「难度分布」「标签统计」有。违反 README 的「不计入公共统计」承诺——任何访客都能看到某人今天在私有草稿上提交了多少次、错判分布。`profile.js:455-461` 的 `getUserDetail` 热力图同样没过滤。 |
| A5 | **管理员封禁 / 重置密码不写审计** | `server/api/system/admin.js:142-155`、`:314-328` | 只有 `updateUserInfo`（`:210`）调了 `recordEvent`；`setBlock` / `setBlockBatch` / `resetPassword` 都不留痕。发生争议时无法追溯「谁封的、谁改的密码」。`resetPassword` 还用 `Math.random().toString(36)` 生成临时密码（`:322`），不是 CSPRNG。 |
| A6 | **两个内存表只增不减** | `server/api/account/user.js:462`（`lastSent`）、`:247`（`loginFails`） | 验证码限频按 `ip:purpose` 写入、登录退避按 `account:ip` 写入，都没有定期清扫。攻击者用随机账号 + 随机 XFF（见 1.4）可以让这两张 Map 无限增长，最终 OOM。`rateLimit.js` 有 `sweep`，这两个没有。 |

### 11.2 数据层「现在不疼、以后会疼」

| # | 问题 | 位置 | 说明 |
|---|---|---|---|
| B1 | `submission` **没有 `pid` 索引** | 线上库实测索引只有 `cid / judgeResult / sid / submitTime / uid / virtualId` | 而每次评测结束都会跑 3 条按 pid 的聚合：`updateProblemSubmitInfo` 两条 COUNT（`judge/core.js:251,253`）+ `updateProblemStat` 的 GROUP BY（`problem/core.js:517-521`）。`EXPLAIN` 显示 `type=ALL`、`Using temporary; Using filesort`。335 行时无感，10 万行后每交一题扫三遍全表。 |
| B2 | `submissionDetail` / `contestPlayer` / `contestProblem` / `userAudit` 都只有主键 | 线上库实测 | 前者的查询全是 `WHERE sid=?`（`judge/core.js:289`），后三者按 `cid`/`uid` 查。小表暂不致命，但 `submissionDetail` 会随提交线性增长（每题每点一行）。 |
| B3 | 弱类型比较混入 ID 判断 | `judge/core.js:304`（`target.judgeResult !== AC`）等 | 依赖驱动把 `INT` 返回成 number；一旦换 `mysql2` 或开 `typeCast` 配置就会全部失效。同类还有 `contest/policy.js:34` 的 `contest.host === session.uid`。 |
| B4 | `mysql@2.18.1` 已停止维护 | `server/package.json:22` | 上游最后发版 2020-01，官方推荐 `mysql2`；`express-mysql-session` 也同时支持。迁移成本不高，但越晚越难。顺带：`web` 的 `xterm@5` 已改名为 `@xterm/xterm`。 |

### 11.3 前端

| # | 问题 | 位置 | 说明 |
|---|---|---|---|
| C1 | 注册页两个字段不是响应式的 | `web/src/components/user/userReg.vue:60-64` | `data()` 只声明了 `name/pwd/rePwd`，模板却 `v-model="userInfo.email"`（`:15`）与 `v-model="userInfo.verifyCode"`（`:25`）。Vue 3 对新增属性不做响应式追踪，输入能写进对象、但视图/校验/清空不可靠。补进 `data()` 即可。 |
| C2 | 18 个 `el-form` 无一个 `:rules` | 全仓 | 且 `userReg.vue:14,21,24,31` 的 `prop` 全填错（邮箱填 `name`、验证码填 `pass`）。Element Plus 的表单校验形同虚设，错误提示全靠手写 if。 |
| C3 | `pageSize` 由前端直接透传 | `components/contest/components/contestRank.vue:393` 等 | 与服务端 A1 呼应：前端不做上限，服务端也不做，`el-pagination` 的 `sizes` 一旦被改成大数就放大成整表查询。 |
| C4 | 大量 `.then()` 无 `.catch()` | `pasteEdit.vue:33-63`、`pasteView.vue:57-78`、`announcementView.vue:36-42` 等 | 断网/500 时浏览器控制台报未处理 rejection，界面无任何反馈。 |
| C5 | `indexPage.vue` 的组件 `name` 写成了 `myHeader` | `web/src/components/indexPage.vue:449` | 复制粘贴残留，影响 devtools 与 keep-alive 推断。 |

### 11.4 工程与文档一致性

- **文档与实现漂移**：`server/test/manifest.js:24` 写「判题六题型」，实际 `test/e2e/judge_types.js` 只测 C++ 传统题（AC/WA/RE）；`docs/testing.md:15-28` 的 logic 脚本表只列 5 个，实际 12 个；README 的功能章节仍描述「单一默认题面」，而代码早已有 `problemLocale` 多语言结构（只是没启用）。
- **`docs/ops-maintenance.md:11` 说后端监听 `127.0.0.1:1234`**，与 A3 不符。
- **`JUDGE.CLIENT_KEY` 文档**（README 配置说明）说「由后台评测监控生成/重置」，实际后台生成的是 `judgeClient.clientKey` 表字段，`receiveTask` 读的是 `config.json` 里的同名项 —— 两套 key 并存且互不认，运维很容易配错。
- **`.git` 99MB**：`Archive.zip` 60.6MB 虽已从 HEAD 删除，仍在历史里；`web/dist.zip` 3.4MB 同样。清理历史时一并处理（见 1.1）。

### 11.5 建议追加到「第一批」的修复

1. `paginate()` 加 `pageSize ∈ [1, 200]` 与 `pageId ≥ 1` 的硬上限（`util.js`）。
2. `uncaughtException` 改为记录后 `process.exit(1)`。
3. `app.listen(1234, '127.0.0.1')`。
4. `getUserPublicInfo` / `getUserDetail` 的热力图与结果分布补 `p.scope=0`。
5. `setBlock*` / `resetPassword` 补 `recordEvent`，临时密码改用 `crypto.randomBytes`。
6. `userReg.vue` 补 `email` / `verifyCode` 到 `data()`，修正 `prop`。

---

## 附：本次审查的验证记录

| 实验 | 结果 |
|---|---|
| 在历史提交中检索当前 SMTP 口令 | 命中 `ff8f4b0c` / `bde56b32` / `eb70f550`，且均为 `origin/next` 祖先 |
| 用兜底密钥签发并验证 `downloadCase` token | 通过（可伪造） |
| 起服务后匿名伪造 `downloadProblemFile` token 下载 `data/1/1.out` | **200，拿到标准答案 `1805296`** |
| 匿名 `getProblem {pid:1,testData:true}` | 200，返回全部测试点文件名与大小（`getProblem` 在白名单，`testData` 字段无需 manage 权限） |
| 匿名 `POST /api/judge/getSubmissionList {pageSize:-5}` | 202，正文直接回显 `You have an error in your SQL syntax ... near '-5'` |
| 匿名 `POST /api/judge/getSubmissionList {pageSize:1000000}` | 200，一次返回全部 221 条记录（无上限） |
| `EXPLAIN SELECT ... FROM submission WHERE pid=1 GROUP BY ...` | `type=ALL`，`Using temporary; Using filesort` |
| `show index from contestProblem / contestPlayer / submissionDetail / userAudit` | 均为仅 `PRIMARY` |

> 以上均在本地开发库完成；本地服务已停、伪造的 token 与下载文件已清理，未对生产做任何写操作。
| 向 `submission.code` 插入 70,000 字符 | `ER_DATA_TOO_LONG`（列类型 `text`） |
| `show index from submissionDetail / contestPlayer` | 仅 `PRIMARY` |
| 本地库规模 | 28 用户 / 335 提交 / 22 题 / 104 session |
| `buildEndpointMap()` | 12 个权限 key、34 个端点（路由总数 282） |

---

## 修复记录 · 第一批（2026-10-21，`next` 工作区）

| 项 | 改动 | 文件 |
|---|---|---|
| 兜底密钥 fail-fast | 删除公开兜底常量；缺失 / `<...>` 占位符 / 长度 < 16 时抛错并中止启动 | `server/sessionSecret.js`、`server/storage.js`、`server/app.js` |
| CI / 本地密钥 | CI 生成配置时注入固定测试密钥；本地 `config.json`（git-ignored）补 64 位随机值 | `server/scripts/ci_config.js` |
| `receiveTask` 逐机鉴权 | 先查 `judgeClient` 表（`enabled` + `allowedHosts`），再回退部署级 `JUDGE.CLIENT_KEY`；空 key 一律拒绝；通过后刷新 `lastSeenAt` | `server/api/judge/core.js` |
| 真实客户端 IP | `app.set('trust proxy', 'loopback')`；IP 统一取 `req.ip`；nginx 模板改为 `X-Forwarded-For $remote_addr`；`eventReporter` 不再回退原始 XFF | `server/app.js`、`server/eventReporter.js`、`deploy/upgrade/nginx-nywoj.conf` |
| `code` 列 | 幂等迁移 `TEXT → MEDIUMTEXT`，`schema.sql` 同步；提交长度改按 UTF-8 字节、`codelength` 记字节数 | `server/db/add_submissionCodeMedium.sql`、`server/db/schema.sql`、`server/api/judge/core.js`、`server/api/contest/contest.js`、`deploy/upgrade/cloud-upgrade.sh` |
| 分页上下限 | `pageSize ∈ [1,200]`（默认值同样截断）、`pageId ≤ 1000000`、非整数回落 | `server/db/util.js` |
| 回归 | 新增 `pagination_guards`、`receive_task_auth` 两个 logic 脚本并登记进 manifest；logic 全量 14/14 通过 | `server/test/logic/*`、`server/test/manifest.js` |
| 文档 | README 配置说明、运维手册「配置必填项」、testing 脚本表 | `README.md`、`docs/ops-maintenance.md`、`docs/testing.md` |

**仍需人工完成（代码改不了）**：

1. 轮换 163 SMTP 授权码与数据库口令 —— 它们仍在公开仓库历史中。
2. 生产 `server/config.json` 补 `SESSION.secret` / `STORAGE.SIGN_SECRET`（缺失时新版会拒绝启动）。
3. 生产 `/etc/nginx/nginx.conf` 同步 `X-Forwarded-For $remote_addr`（该文件不在仓库内）。
4. 部署时执行 `db/add_submissionCodeMedium.sql`（已加入 `cloud-upgrade.sh` 清单，会随升级自动跑）。

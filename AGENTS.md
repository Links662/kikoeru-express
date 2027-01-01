# kikoeru-express Agent Guide

## 适用范围

本文件约束 `kikoeru-express` 仓库。开始修改前先阅读工作区根目录的 `AGENTS.md`；本文件补充后端实现细节，冲突时以更具体、更新的约束为准。

## 项目定位

- Node.js >= 22，CommonJS 项目。
- Express 5 API 服务，使用 SQLite + Knex 保存作品、用户、评论、收藏和播放历史。
- 同时托管前端构建产物 `dist/`（存在时），并为管理员扫描页面提供 Socket.IO 通道。
- 扫描和抓取在子进程中执行，Web 进程通过 IPC 汇总进度。

## 常用命令

```powershell
npm ci
npm run dev
npm start
npm test
```

- `npm run dev`：nodemon 启动，忽略 `config/` 和 `sqlite/`，默认监听 `8888`。
- `npm start`：普通启动。
- `npm test`：先执行 ESLint，再以 `NODE_ENV=test` 运行 Mocha。
- 单个测试文件：`npx cross-env NODE_ENV=test mocha test/subtitles.js`。
- 不提供外部扫描命令；所有扫描操作只能通过扫描子系统启动，不得直接执行 worker 或另建扫描进程。

## 目录职责

| 路径 | 职责 |
| --- | --- |
| `app.js` | HTTP/HTTPS、静态前端、全局错误处理、Socket 初始化 |
| `api.js` | `/api` JWT 中间件、账户状态复核 |
| `socket.js` | 管理员 Socket.IO 鉴权、扫描指令和事件广播 |
| `config.js` | 默认配置、`config/config.json` 读写；五个全局内容/播放器参数及读取辅助 |
| `auth/` | JWT 签发与校验；`utils.js` 的 `getCurrentUsername(req)` 解析当前请求用户名 |
| `routes/` | HTTP 路由、参数校验、响应格式 |
| `database/db.js` | 所有 Knex 查询、事务和 API 数据整理 |
| `database/schema.js` | 新数据库基线表结构和 `staticMetadata` 视图 |
| `db-migrations/` | 现有数据库需要手动执行的 SQL 升级脚本 |
| `filesystem/` | 文件列表、封面资源、扫描子进程 |
| `state/scanTask.js` | 扫描任务、来源、状态、启动结果的显式结构与工厂 |
| `state/scanQueue.js` | 扫描队列唯一状态源、状态转换和公开读取视图 |
| `state/scannerState.js` | 扫描子进程生命周期、队列副作用和状态发布 |
| `state/scanScheduler.js` | 扫描自动化的持久化配置、Cron 定时触发和下次执行时间 |
| `scraper/` | DLsite/HVDB 抓取和重试 |
| `test/` | Mocha 测试 |

## 运行时链路

1. `app.js` 加载 `config.js`，挂载 JSON/urlencoded 解析、可选 gzip、历史回退、API 和 `dist/`。
2. 除 `GET /api/health` 和 `POST /api/auth/me` 外，启用认证时的 `/api` 请求都要求 HS256 JWT。
3. JWT 通过后，`verifyUserState` 每次回库检查账户是否仍存在、是否被禁用，并用数据库中的用户名和用户组覆盖 token 内容。
4. 管理员扫描页面通过 Socket.IO 发送 `PERFORM_SCAN`、`PERFORM_UPDATE`、`PERFORM_TAG_SCAN`、`KILL_SCAN_PROCESS`；在线刷新会先刷新元数据，并对同一批按数量和过期时间选中的作品扫描字幕和维护封面。
5. `state/scannerState.js` 只允许一个子进程运行，以队列头作为当前任务，并向所有 Socket 客户端广播派生的 `SCAN_STATE`。
6. `GET /api/scanner/state` 仅作为 Socket 不可用时的管理员轮询兜底。
7. `state/scanScheduler.js` 在正常服务启动后加载启用的自动化配置，到点后只能调用 `scannerState.startScan()`；扫描忙时按任务类型去重后排队。

## 数据库与迁移（强制）

- 数据库文件默认在 `sqlite/db.sqlite3`；表结构基线在 `database/schema.js`，当前 `dbVersion` 为 `20261231`。
- 修改数据库结构、字幕存储或字幕扫描行为前，必须阅读：
  1. `db-migrations/README.md`
  2. 相关 SQL 文件
  3. 工作区根说明提到的 `CHANGELOG.md`（目前版本变更记录实际写在 `db-migrations/README.md` 中；若以后新增该文件，必须一并阅读和维护）
- 现有数据库通过手动执行 `db-migrations/*.sql` 升级。不要新增启动时自动识别旧库并迁移的逻辑，也不要重新启用 `app.js` 中被注释掉的 `initApp()` 自动升级路径。
- 新增结构变更时同时处理：
  - `database/schema.js` 的新库基线；
  - `db-migrations/` 中针对旧库的 SQL；
  - `db-migrations/README.md` 的版本记录与执行顺序；
  - 必要的迁移测试。
- `t_work.nsfw` 是 `NOT NULL DEFAULT 1`。无法确定年龄分级时按 R18 处理。
- `staticMetadata` 是 API 主要读取的视图。修改 `t_work`、`t_circle`、标签或声优关系后，必须重建该视图，并保持 `circle_name`、`subtitle`、`tagObj`、`vaObj` 等字段契约。
- `t_tag(id, name)` 保持原结构，继续供作品查询读取。
- `t_tag_translation(id, locale, name)` 保存多语言标签名称，主键为 `(id, locale)`。作品导入和刷新只维护 `t_tag`，不写翻译表；标签扫描在分类页同步后，会为完全缺失翻译的标签选择关联作品，抓取三种 locale 名称补齐缺失行。
- `t_app_setting.tagLanguage` 是全站标签显示语言；全局语言变化或标签列表扫描完成后，只更新存在目标语言非空翻译的标签，其他 `t_tag.name` 保持不变。
- 作品导入和刷新时请求 DLsite 的语言统一使用 `t_app_setting.tagLanguage`，不维护独立的抓取语言配置。
- 旧个人参数表 `t_user_setting` 由 `db-migrations/20261231_drop_user_settings.sql` 删除；新库基线不再创建该表，`20261230_add_user_settings.sql` 仅作为历史迁移保留。删除脚本不迁移旧个人值，需要旧值应在执行前自行备份或写回全局。`pageSize`、`listPageSize`、`recentCount`、`rewindSeekTime`、`forwardSeekTime` 是 `config.js` 的全局运行时配置（`runtimeDefaults` 默认值 12/50/20/5/30，保存在 `t_app_setting`），所有账号共用同一组值。读取当前用户名的规则是认证开启用 `req.user.name`、认证关闭用 `admin`，只用于密码、收藏、历史、评论等按用户隔离的数据。
- 播放历史是 `(work_id, user_name)` 一条记录。SQLite 仍用文本列 `t_history.file_index` 保存曲目标识：新记录写稳定 `track_id`，旧记录留原数字索引，无需迁移；评论主键是 `(user_name, work_id)`；标签收藏等使用 `t_favourite`。

## 字幕规则（强制）

- 持久字段是 `t_work.subtitle`，API 字段是 `metadata.subtitle`，对前端输出布尔值。
- “有字幕”的定义是作品目录中存在任意 `.lrc` 文件，扩展名判断不区分大小写。
- `.srt`、`.ass` 可以作为文本文件播放，但不算字幕状态。
- `filesystem/utils.js` 的 `hasLrc()` 是判定入口；`filesystem/scanner/subtitleOperation.js` 负责检查单个作品并回写数据库，由 `librarySingleProc` 按流程计划调度。

## 扫描子系统

- `state/scanTask.js` 定义任务结构，`state/scanQueue.js` 定义有序任务队列和公开读取视图；新增字段、来源、状态或队列转换时先扩展对应模型并更新契约测试。
- 队列唯一状态源是 `queue.tasks`：头元素是当前或最近任务，后续元素只能是等待任务；公开状态只能通过 `getScanState()` 从队列派生。
- 所有扫描操作都必须通过扫描子系统启动；管理页面、API、自动化调度器等触发来源最终只能调用 `scannerState.startScan()`，不得绕过队列状态、单进程互斥和事件广播。
- `SCANNER_ENTRY` 只映射 `scan`、`update`、`tags`。`update` 对应的 `libraryRefresh` 负责调用 `getWorksDueForMetadataScan()` 选择目标作品，并用统一操作计划把这些作品交给 `librarySingleProc` 执行元数据、字幕和封面操作。
- 所有扫描 worker 统一返回 `ScanTaskSummary.stages`，每个阶段为 `ScanStageResult`：`stage`、`succeeded`、`skipped`、`failed`、`pending`；worker 执行器按任务类型校验阶段顺序并发送 `SCAN_FINISHED`，任务状态只保存结构化 `summary`，不保存展示文案。
- 在线刷新的目标作品集由 `metadataScanBatchSize` 和 `metadataScanStaleDays` 选择；即使单个作品元数据抓取失败、下架或受限暂停，其他阶段仍处理同一批作品。
- 扫描阶段允许值、结果结构和任务类型对应关系统一由 `state/scanDefinitions.js` 与 `filesystem/scanner/contracts.js` 定义并在运行时校验；新增扫描类型、阶段或结果字段时必须同步更新 `test/scanner-contracts.js` 和 `test/operation-runner.js`。
- 作品操作由 `WorkOperationPlan` 控制，`false` 表示该流程不启用此操作；本地扫描发现已有作品时直接跳过，不创建空操作计划。
- 封面单作品操作由 `coverOperation` 根据模式选择 `maintain` 或 `fetch`，不得再通过 `libraryScan` 复用本地库扫描。
- `libraryScan` 只负责本地库扫描编排；目录发现位于 `libraryDiscovery`，新作品导入与操作执行位于 `librarySingleProc`，路径重映射与失效数据清理位于 `libraryReconciliation`。
- 封面维护必须沿用 `coverUpgradeIntervalDays` 与 `coverUpgradeTypes`，不要因为并入在线刷新改成每次强制重取原图。
- worker 通过 `process.send()` 上报 `SCAN_TASKS`、`SCAN_FAILED_TASKS`、`SCAN_MAIN_LOGS`、`SCAN_RESULTS`、`SCAN_FINISHED` 等事件。
- 所有扫描 worker 都必须由服务端通过 `scannerState.startScan()` fork；没有 IPC 时会主动退出。
- 不要把扫描进程状态分散到路由、Socket 或组件中。新增扫描类型时修改 `SCANNER_ENTRY`，继续复用 `scannerState.startScan()`。
- 自动化配置保存在 `t_scan_automation`；CRUD 走管理员 `/api/scanner/automations`，配置变更后立即重载内存定时器。
- Cron 只接受五段“分 时 日 月 周”，按容器环境变量 `TZ` 解释；服务停机期间错过的时间不补跑。
- 单个作品失败不能中断整场扫描；沿用现有计数、失败任务和日志汇总方式。
- 封面写入使用 `.part` 临时文件、JPEG 头校验和原子重命名。不要直接覆盖正式封面。

## API 与数据约定

- 路由层保持薄，数据访问和事务放在 `database/db.js`。
- 作品与分类列表使用 `{ pagination: { current_page, page_size, total_count } }`。
- `staticMetadata` 行在输出前经过 `routes/utils/normalize.js`：
  - `nsfw`、`subtitle` 转布尔；
  - `circle_id`/`circle_name` 转为 `circle: { id, name }`；
  - 解析 `rate_count_detail`、`rank`、`tagObj`、`vaObj`；
  - 删除内部 JSON 字段。
- 前端依赖 `id`、`title`、`circle`、`tags`、`vas`、`nsfw`、`subtitle` 等字段；修改响应结构时同步检查 `kikoeru-quasar`。
- 作品 URL 和封面路径使用 `formatRJLabel()`。6 位旧编号补足 6 位，数值达到 `1,000,000` 后使用 8 位。
- 曲目 `hash` 格式为 `${workId}/${trackId}`。`trackId` 为 `t-` 加作品内相对路径（保留大小写，组件用 `/` 分隔）的 UTF-8 base64url。曲目树、媒体流、下载和 LRC 响应统一使用稳定 ID；媒体路由只匹配服务端枚举的文件，不解码请求标识用于路径，兼容旧数字 URL。
- 播放历史 `PUT /api/history` 和 `GET /api/history/by-track` 使用 `track_id`；数字历史仍以 `file_index` 表示。历史响应稳定记录为 `track_id` 字符串与 `file_index: null`，旧记录为 `track_id: null` 与原数字 `file_index`。按稳定 ID 恢复旧记录时，只允许当前请求音频的文件名与旧记录完全相同，且该文件名在作品中唯一对应一首音频；不靠旧序号猜测。
- 浏览器 `<audio>`、`<img>` 和下载链接通过查询参数携带 `?token=`，不要假设这些请求能带 Authorization 头。

## 认证与安全

- 密码只接受 `$scrypt$...` 哈希；旧 MD5 哈希不再兼容，只能通过密码重置模式重新设置。
- JWT 使用 HS256、固定 issuer/audience，并通过数据库复核账户状态。不要删除逐请求复核。
- Socket 在启用认证时只允许 `administrator` 连接；token 可来自 `x-auth-token`、查询参数或 handshake auth。
- `jwtsecret` 不得通过管理配置接口返回或写入日志。
- 密码重置模式仅由 `KIKOERU_PASSWORD_RESET=1` 开启，只提供一次性重置页面，不挂业务 API，不初始化 Socket。不要把该模式变成长期接口。
- 管理员修改/删除/禁用账户后，继续使用 `state/userSockets.js` 主动断开对应 Socket。
- 用户修改自己的密码只能通过 `PUT /api/credentials/password`（需要校验当前密码）；`PUT /api/credentials/user` 不再改密，管理员只能通过 `POST /api/credentials/user/reset-password` 把密码重置为随机字符串。密码变更不会吊销已签发的 JWT，前端在改密成功后主动结束会话。
- 个人设置入口只剩「修改密码」（前端头像菜单中的弹窗）；`GET/PUT /api/credentials/settings` 已移除。内容与分页、播放器快进/快退秒数改由全局设置接口管理，不再按账号保存。

## 配置与环境变量

- 默认配置在 `config.js`，运行配置在 `config/config.json`（gitignored）。首次导入 `config.js` 可能创建配置文件。
- `FREEZE_CONFIG_FILE` 阻止写回配置文件。
- `PORT` 覆盖监听端口；默认媒体目录跟随后端代码目录下的 `VoiceWork`。
- `NODE_ENV=production` 或 `config.production=true` 会强制开启认证。
- `NODE_ENV=development` 会额外提供 `VoiceWork` 静态目录，仅用于开发。
- 修改监听方式、认证、数据库或封面路径等启动配置后需要重启服务。
- `GET/PUT /api/config/admin` 的全局字段为 `page_size`、`list_page_size`、`recent_count`、`rewind_seek_time`、`forward_seek_time`（整数范围依次为 1..100、1..200、1..100、1..60、1..300，越界返回 422）；`GET /api/config/shared` 返回 `{ shared_config: { rewind_seek_time, forward_seek_time } }`。路由层映射到内部配置与既有持久化键，不改为按用户读取。

## 命名规则（与前端共用）

| 边界 | 规则 | 示例 |
| --- | --- | --- |
| 第一方 REST 请求、响应、查询参数、Socket 数据 | `snake_case`，包括嵌套字段和作为字段名使用的排序选项 | `updated_at`、`dl_count`、`review_text`、`page_size`、`track_id` |
| 第一方 URL 路径段 | `kebab-case` | `/api/history/by-track` |
| JavaScript 内部变量、函数、领域对象属性 | `camelCase`；类和 Vue 组件名用 `PascalCase` | `updatedAt`、`getWorkMetadata`、`AudioEngine` |
| 常量、Socket 事件、IPC 消息类型、Vuex mutation 名 | `UPPER_SNAKE_CASE` | `HISTORY_UPDATED`、`SET_QUEUE` |
| 新增数据库表、列、视图 | `snake_case` | `t_review.updated_at` |

- 前后端共享的字段只定义一种拼写；例如进度排序和响应都叫 `updated_at`，按原始时间排序、显示时格式化。不要增加旧字段别名或同时接受两种拼写。
- 携带 API 数据的对象保留 `snake_case`；仅在进入内部模型时显式映射。数据库行、外部接口、配置和 IPC 的字段按各自边界约定读取，不把整份 JSON 递归转换；ID 字典键、用户文本以及外部提供的字段名不是要重命名的字段。
- 现有 SQLite 对象（包括历史视图 `staticMetadata`）、持久化配置键、浏览器存储键及第三方协议不因代码命名整理自动迁移。需要对外输出时在 API 边界显式转换。
- 修改跨端契约时，同步修改生产方、消费方和测试；已有实现改名不通过同时输出旧名兜底。

## 编码约定

- 使用 CommonJS、2 空格缩进，不引入构建步骤或 TypeScript。
- 路由参数统一使用 `express-validator` 和 `routes/utils/validate.js` 的 `isValidRequest()`。
- Express 5 的 `path-to-regexp` 不支持旧式正则参数和可选参数；需要约束路径时使用通用参数加校验，参考 `routes/metadata.js` 的 `mapFieldParam`。
- 数据库查询使用参数绑定；不要在请求处理里拼接用户输入 SQL。
- 需要返回特定 HTTP 状态时使用 `database/db.js` 的 `httpError()` 或路由层明确状态码。
- 保持现有中文用户提示风格；日志中可以记录上下文，但不能记录密码、JWT 或重置令牌。
- 所有的代码修改不要考虑迁移问题，如有需要直接告诉我手动迁移的方法即可

## 验证清单

- 修改后端逻辑后至少运行 `npm test`。
- 涉及封面、字幕、迁移、筛选、URL 拼接或作品 ID 时，运行对应 `test/*.js`。
- 扫描相关修改至少验证：单进程互斥、失败作品继续执行、队头状态转换、排队与去重、终止清队，以及 Socket 断线后的队列状态查询。
- 涉及媒体路径时同时检查 Windows 反斜杠和多级子目录。
- 数据库变更必须验证迁移后的 `PRAGMA foreign_key_check`、视图字段和旧数据回填。

## 易踩坑

- `app.js` 里 `initApp()` 当前是注释状态；不要因为“服务能启动”就认为旧库会自动升级。
- `normalize()` 假定部分 JSON 字段可解析；新增可空字段时要处理 `null`，避免整个列表接口 500。
- 搜索关键词的 OR 条件必须整体分组，否则后续 `nsfw`/`subtitle` 过滤只作用于最后一个 OR 分支。
- 封面类型只允许 `main`、`sam`、`240x240`，并兼容旧的 `sam@2x`、`sam@3x`、`360x360` 请求；未知类型必须回退 `main`，不能参与路径拼接。
- 不要直接编辑 `node_modules/`、`VoiceWork/`、`sqlite/`、`covers/`、`config/config.json` 或运行产物 `dist/`。

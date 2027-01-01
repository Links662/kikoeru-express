# Kikoeru 后端

基于 Express 和 SQLite 的音声流媒体服务。支持多目录扫描、DLsite 元数据与封面更新、LRC 字幕、检索排序，以及按账号保存的播放历史、评分、短评和收藏。

## 本地运行

需要 Node.js 22 或更高版本。

```bash
npm ci
npm start
```

默认监听 `8888`。开发时可用 `npm run dev` 自动重启，`npm test` 运行 ESLint 和 Mocha。前端可单独启动 `kikoeru-quasar`，也可将构建产物放入 `dist/`。Docker 部署由 `kikoeru-deploy` 管理。

## 运行与维护

- **认证**：`NODE_ENV=production` 强制启用 JWT。新库的初始管理员为 `admin`，默认密码为 `admin`，对外开放前务必修改。禁用、删除或调整用户组后，后续请求按数据库中的账号状态鉴权。
- **密码恢复**：旧 MD5 密码不再支持。仅在受控环境中用 `KIKOERU_PASSWORD_RESET=1` 启动，按终端提示使用一次性令牌重置管理员密码。此时不提供业务接口，完成后取消该变量并重启。
- **存储**：`config/config.json` 保存启动配置，`sqlite/db.sqlite3` 保存业务数据和运行设置。内容分页与播放跳转秒数由管理员在「全局设置」统一配置。
- **升级**：旧库需先备份并按[迁移说明](db-migrations/README.md)手动升级。删除 `t_user_setting` 不会迁移旧个人值。
- **扫描**：本地扫描、在线刷新和标签同步共用一个任务队列。自动化使用五段 Cron，按 `TZ` 执行。在线刷新按数量和过期时间选取作品，同步更新元数据、字幕状态和封面。

## 感谢
本项目的大部分后端代码来自于开源项目 [kikoeru](https://github.com/nortonandrews/kikoeru)

## 声明
本项目作为开源软件，本身不包含任何版权内容或其它违反法律的内容。项目中的程序是为了个人用户管理自己所有的合法数据资料而设计的。
程序作者并不能防止内容提供商（如各类网站）或其它用户使用本程序提供侵权或其它非法内容。程序作者与使用本程序的各类内容提供商并无联系，不为其提供技术支持，也不为其不当使用承担法律责任。

## 许可协议
GNU General Public License v3.0

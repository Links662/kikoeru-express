# 数据库迁移说明

本目录位于 `kikoeru-express` 项目内，用于保存数据库结构迁移脚本、版本记录和操作说明。

# 数据库版本变更记录

## 20261231 - 删除遗留个人设置表（结构变更）

迁移文件：`20261231_drop_user_settings.sql`

`dbVersion` 从 `20261230` 升级为 `20261231`；新数据库基线（`database/schema.js`）不再创建 `t_user_setting`。应用代码已不再读写该表。旧的 `20261230_add_user_settings.sql` 只作为历史迁移保留；如果从更早版本依次升级，最终由本脚本删除该表。

**写入位置：** 五个参数 `pageSize`、`listPageSize`、`recentCount`、`rewindSeekTime`、`forwardSeekTime` 是 SQLite 运行时配置，保存在数据库表 `t_app_setting`，不是 `config/config.json`。本脚本只删除遗留表，不修改 `config/config.json`。

### 结构变更

- 删除 `t_user_setting` 表。该表此前保存按账号的内容/分页、播放器参数；当前功能已回到全局设置，不再需要它。
- 不迁移 `t_user_setting` 中的旧个人值；脚本只执行 `DROP TABLE IF EXISTS t_user_setting`。需要保留某个账号旧值时，应在执行前自行备份，或先写回 `t_app_setting`，再执行本脚本。
- 如果此前执行过 `20261230_add_user_settings.sql`，五个全局键当时已被删除；删除旧表后，启动时若 `t_app_setting` 中仍没有这五个键，就使用 `config.js` 的默认值 `12 / 50 / 20 / 5 / 30`。管理员可在「全局设置」里重新配置。

### 迁移步骤

1. 停服并备份 `sqlite/db.sqlite3`。
2. 执行迁移脚本：

```bash
sqlite3 -bail data/sqlite/db.sqlite3 < kikoeru-express/db-migrations/20261231_drop_user_settings.sql
```

3. 启动服务，在管理后台确认「全局设置」五项和页面分页正常。

脚本使用 `DROP TABLE IF EXISTS`，可重复执行；未创建过 `t_user_setting` 的数据库也可以安全执行。

### 验证

- 执行 `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 't_user_setting';`，结果应为空。
- 确认 `t_app_setting` 中的 `tagLanguage` 等其它全局配置仍在；五个参数可以在管理后台读取、保存。
- 以不同账号登录，确认作品/分类分页、最近播放数量和播放器快进/快退秒数一致。
- 执行 `PRAGMA foreign_key_check;`，结果应为空。

## 20261230 - 用户设置

迁移文件：`20261230_add_user_settings.sql`

执行前提：数据库已执行完现有 `20261128` 系列迁移（`t_user` 和 `t_app_setting` 已存在）。这是 20261230 时的迁移，执行顺序在 `20261128` 系列之后；其行为已被顶部的 20261231 说明取代。

### 结构变更

- 新增 `t_user_setting(user_name, key, value, updated_at)`，主键为 `(user_name, key)`。
- `user_name` 外键指向 `t_user(name)`，`ON UPDATE CASCADE ON DELETE CASCADE`；删除用户时个人设置一并清理。
- `value` 以 JSON 文本保存，与 `t_app_setting` 风格一致；`updated_at` 默认 `CURRENT_TIMESTAMP`。
- 迁移把旧 `t_app_setting` 中 `pageSize`、`listPageSize`、`recentCount`、`rewindSeekTime`、`forwardSeekTime` 的当前值复制给每个现有用户，已有同名用户设置的行保留不覆盖（`INSERT OR IGNORE`）。
- 复制完成后从 `t_app_setting` 删除这五个键；其他全局设置保持不变。
- 迁移脚本可以重复执行：表已存在时跳过建表，旧键已删除时不会再次复制。
- 新数据库基线的 `dbVersion` 更新为 `20261230`，并同步创建 `t_user_setting`。

### 行为变化

- 这五项不再作为全站配置，`config.js` 的 `runtimeDefaults` 和 `GET/PUT /api/config/admin` 都不再包含或写入它们。
- 每名用户通过 `GET /api/credentials/settings` 读取、`PUT /api/credentials/settings` 保存自己的值；只能读写当前登录账号，请求体不能指定其他用户名。
- 可选范围：`pageSize 1..100`、`listPageSize 1..200`、`recentCount 1..100`、`rewindSeekTime 1..60`、`forwardSeekTime 1..300`；超出范围、非整数、未知键和空更新返回 `422`。
- 没有设置行的用户使用默认值：`pageSize=12`、`listPageSize=50`、`recentCount=20`、`rewindSeekTime=5`、`forwardSeekTime=30`。
- 作品列表分页、社团/标签/声优列表分页、进度/评分列表分页、最近播放数量和播放器快进/快退秒数都改为按当前用户设置生效。
- 迁移前已有用户会继承旧的全站值；迁移后新建的用户使用默认值。
- 旧值由 SQL 原样复制；如果旧值超出当前用户设置范围或不是整数，`userSettings.js` 读取时会回退默认值（例如旧 `pageSize` 超过 100 时按 12 处理）。

### 手动迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 对数据库执行 `20261230_add_user_settings.sql`（可重复执行）。例如 `sqlite3 -bail sqlite/db.sqlite3 < db-migrations/20261230_add_user_settings.sql`；`-bail` 可避免复制失败后仍继续删除旧全局键。
3. 启动服务，确认 `t_user_setting` 已建立，`t_app_setting` 中已不存在这五个键。
4. 分别用普通用户和管理员登录，确认个人设置可以保存，作品/列表分页和播放器快进快退按各自设置生效；管理员确认管理配置中不再出现这五项。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 执行 `PRAGMA foreign_key_list(t_user_setting);`，确认 `user_name` 指向 `t_user(name)`，`on_update` 和 `on_delete` 均为 `CASCADE`。
- 执行 `PRAGMA table_info(t_user_setting);`，确认 `(user_name, key)` 为主键、`updated_at` 非空且默认 `CURRENT_TIMESTAMP`。
- 确认迁移前 `t_app_setting` 中的五个键已删除，且迁移前每个用户都能读到对应的旧值（原本已有同名设置的用户保留原值）。
- 确认迁移后新建的用户或缺少设置行的用户通过接口返回默认值。

## 20261128 - 扫描自动化

迁移文件：`20261128_add_scan_automations.sql`

执行前提：数据库已执行完现有 `20261128` 系列迁移。

### 结构变更

- 新增 `t_scan_automation`，保存扫描操作、五段 Cron、启用状态和上次触发结果。
- 同一扫描操作与 Cron 组合不可重复。
- 新数据库基线同步创建该表。

### 手动迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 对数据库执行 `20261128_add_scan_automations.sql`。
3. 启动服务，在管理后台的扫描页新增一条自动化配置并确认下次执行时间。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 确认 `t_scan_automation` 与索引 `idx_scan_automation_type_cron` 存在。
- 确认手动扫描与自动化触发仍共享同一个扫描进度和单进程互斥。

## 20261128 - 移除标签翻译外键

迁移文件：`20261128_drop_tag_translation_foreign_key.sql`

执行前提：数据库中的 `t_tag_translation` 仍带有指向 `t_tag(id)` 的外键。

### 结构变更

- 重建 `t_tag_translation(id, locale, name)`，保留复合主键 `(id, locale)`。
- 保留全部翻译数据。
- 移除 `t_tag_translation.id → t_tag.id` 外键。

### 迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 执行 `20261128_drop_tag_translation_foreign_key.sql`。
3. 启动服务，执行一次标签列表扫描并检查标签名称。

### 验证

- `PRAGMA foreign_key_list(t_tag_translation);` 应返回空结果。
- `PRAGMA foreign_key_check;` 应返回空结果。
- 翻译记录数量应与迁移前一致。

## 20261128 - 标签多语言

迁移文件：`20261128_add_tag_translations.sql`

执行前提：数据库已执行完 `20261125` 与 `20261128` 系列迁移。

### 结构变更

- 保留原 `t_tag(id, name)` 结构和 `r_tag_work` 外键。
- 新增 `t_tag_translation(id, locale, name)`，主键为 `(id, locale)`。
- 每个标签最多保存 `ja-jp`、`zh-cn`、`zh-tw` 三行；空名称使用空字符串。
- 标签列表扫描更新 `t_tag_translation` 后，会按当前全局语言刷新 `t_tag.name`。
- 全局标签语言实际变化时，也会将该 locale 的名称批量写入 `t_tag.name`。
- 只有目标语言存在非空翻译时才更新对应标签；其余标签名称保持不变。
- 作品抓取发现未知标签 ID 时写入全站标签显示语言对应的名称；已有 ID 永远不覆盖名称。
- 旧标签名称因无法可靠判断语言，不自动迁移；升级后通过标签列表扫描重建名称。
- `staticMetadata.tagObj` 继续从 `t_tag` 输出单一 `name`，不读取翻译表。
- 保留 `t_app_setting.tagLanguage` 作为全站标签显示语言，默认 `zh-cn`；作品抓取也使用该语言。

### 使用步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 对数据库执行 `20261128_add_tag_translations.sql`。
3. 启动服务，在管理后台的扫描页执行一次“扫描标签列表”。
4. 管理员切换全站标签语言后刷新页面，确认有目标语言翻译的标签完成切换，其余标签保持原名称。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 确认 `t_tag` 仍为 `id`、`name` 两列。
- 确认 `t_tag_translation` 为 `id`、`locale`、`name` 三列，同一 `id` 的多个 locale 可以并存。
- 确认缺少目标语言翻译的标签在语言切换后名称不变。
- 确认外键检查结果为空。
- 确认标签扫描完成后常见标签三种名称均已填充。

## 20261128 - 作品元数据刷新时间

迁移文件：`20261128_add_work_update_time.sql`

执行前提：数据库已执行完 `20261125` 系列迁移。

### 结构变更

- `t_work` 新增时间戳 `update_time`，保存最近一次成功更新 DLsite 元数据的时间。
- 新增索引 `idx_t_work_update_time(update_time, id)`，用于按更新时间和作品 ID 选择刷新任务。
- 迁移时使用现有 `insert_time` 回填 `update_time`；`NULL` 表示尚未记录成功刷新时间。

### 行为变化

- 本地扫描新增作品时直接写入 `update_time`，格式与 `insert_time` 相同。
- 刷新作品信息成功后，在同一事务中更新元数据与 `update_time`。
- 每次刷新只选择配置数量内、超过配置天数未更新的作品。
- 服务重启不会重复刷新已经成功更新的作品。

### 手动迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 对数据库执行 `20261128_add_work_update_time.sql`。
3. 启动服务并执行一次“刷新作品信息”，确认任务数量和暂停状态正常。

## 20261128 - 声优 ID 改为自增整数

迁移文件：`20261128_integerize_va_ids.sql`

执行前提：数据库已执行完 `20261125` 系列迁移。

### 结构变更

- `t_va.id` 从 UUID 字符串改为 `INTEGER PRIMARY KEY AUTOINCREMENT`。
- `t_va.name` 增加唯一约束；完全相同的名称复用同一个自增 ID。
- `r_va_work.va_id` 改为整数外键。
- `t_favourite` 中 `field='va'` 的 `item_id` 同步改为新整数 ID 的字符串形式。
- 已有声优名称先按采集规则清洗，并合并清洗后同名的旧记录。
- 新数据库基线的 `dbVersion` 更新为 `20261128`。

### 行为变化

- 抓取器只返回声优名称，不再自行生成 UUID。
- 声优名称会删除成对括号及其内容，并移除名称中的所有空白字符。
- 数据库按精确名称查找声优；不存在时创建自增 ID。
- 旧 UUID 形式的收藏链接和 `vaIds` 查询参数不再兼容。
- 完全相同名称的旧记录会合并为一个声优，相关作品和收藏会去重。

### 手动迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3`。
2. 对数据库执行 `20261128_integerize_va_ids.sql`。
3. 启动服务并确认声优列表、作品详情、收藏和筛选正常。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 确认 `t_va.id` 和 `r_va_work.va_id` 均为整数。
- 确认 `staticMetadata.vaObj` 中声优 ID 已为新整数。
- 确认 `t_favourite` 中声优收藏已完成映射。

## 20261125 - 运行时配置迁移到 SQLite

迁移文件：`20261125_split_runtime_config_to_sqlite.sql`

执行前提：数据库已执行完 `20261018` 系列迁移。

### 结构变更

- 新增 `t_app_setting(key, value, updated_at)`，以 JSON 文本保存运行时配置。
- 新增 `t_root_folder`，保存根目录名称、绝对路径和扫描深度。
- 新数据库基线同步包含以上两张表，`dbVersion` 更新为 `20261125`。

### 手动迁移步骤

1. 停止 Kikoeru 服务并备份 `sqlite/db.sqlite3` 与 `config/config.json`。
2. 对数据库执行 `20261125_split_runtime_config_to_sqlite.sql`。
3. 使用仓库根目录的 `config.example.json` 替换 `config/config.json`，保留原 JWT 密钥并修改为实际部署路径。
4. 在 `t_root_folder` 中准备根目录记录，然后执行 `20261125_add_work_root_folder_id.sql`。
5. 启动服务并检查运行时设置，确认 `t_app_setting` 内容符合预期。

`t_root_folder` 不包含自动导入逻辑，因为迁移脚本无法读取旧 JSON 配置中的路径。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 确认 `t_app_setting` 和 `t_root_folder` 存在。

## 20261125 - 移除根目录 position

迁移文件：`20261125_drop_root_folder_position.sql`

执行前提：数据库中的 `t_root_folder` 仍包含旧 `position` 字段。

### 结构变更

- 重建 `t_root_folder`，移除 `position`。
- 保留根目录 `id`、名称、路径和扫描深度。
- 根目录加载顺序统一按 `id ASC`，不再提供持久化排序功能。

如果数据库是使用更新后的 `20261125_split_runtime_config_to_sqlite.sql` 新建的，则不会创建 `position`，不需要执行此脚本。

## 20261125 - 作品根目录稳定 ID

迁移文件：`20261125_add_work_root_folder_id.sql`

执行前提：先执行 `20261125_split_runtime_config_to_sqlite.sql`。

### 结构变更

- `t_work.root_folder_id` 成为唯一根目录关联字段，外键指向 `t_root_folder(id)`。
- `t_work.root_folder` 名称字段会被删除。
- 外键规则为 `ON UPDATE CASCADE ON DELETE RESTRICT`。
- 新增 `idx_t_work_root_folder_id` 索引。
- 迁移时按旧 `root_folder` 名称匹配 `t_root_folder`，无法匹配时整次迁移失败。

### 行为变化

- 新建作品只保存稳定的 `root_folder_id`。
- 根目录别名或路径变化时，媒体、封面和扫描逻辑只使用 `root_folder_id` 定位，不存在名称回退。
- 仍被作品引用的根目录不能删除。

### 验证

- 执行 `PRAGMA foreign_key_check;`，结果应为空。
- 检查 `t_work` 是否存在 `root_folder_id` 和 `idx_t_work_root_folder_id`。
- 执行根目录 ID 迁移前必须准备好 `t_root_folder`，否则迁移因 `root_folder_id` 非空约束失败。

## 20261018 - 年龄分级不允许为空

迁移文件：`20261018_make_t_work_nsfw_not_null.sql`

执行前提：先执行 `20261018_add_work_subtitle.sql` 和
`20261018_replace_circle_obj_with_circle_name.sql`。

### 结构变更

- `t_work.nsfw` 改为 `INTEGER NOT NULL DEFAULT 1`。
- 重建 `t_work` 时保留原有主键、外键和 `t_work_index`。
- 同步重建 `staticMetadata` 视图，保留 `circle_name` 和 `subtitle` 字段。

### 数据清理

- 现有 `nsfw IS NULL` 的记录按 R18 回填为 `1`。

## 20261018 - 作品字幕状态

迁移文件：`20261018_add_work_subtitle.sql`

### 结构变更

- `t_work` 新增 `subtitle INTEGER NOT NULL DEFAULT 0`。
- `staticMetadata` 视图增加 `w.subtitle`。

### 数据清理

- 删除 `r_tag_work` 中 `tag_id=-1` 的旧关联。
- 删除 `t_tag` 中 `id=-1` 的“中文字幕”伪标签。
- 不迁移、不回填旧伪标签对应的字幕状态。

## 20261018 - 简化 staticMetadata 社团字段

迁移文件：`20261018_replace_circle_obj_with_circle_name.sql`

执行前提：先执行 `20261018_add_work_subtitle.sql`。

### 结构变更

- `staticMetadata` 视图移除 `circleObj` JSON 聚合列。
- 使用 `circle_name` 提供社团名称，`circle_id` 继续提供社团 ID。
- API 归一化仍输出 `metadata.circle = { id, name }`，接口结构不变。

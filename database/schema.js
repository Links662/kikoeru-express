const { knex } = require('./db');
const { runtimeDefaults } = require('../config');

const dbVersion = '20261230';

const createCoreTables = async () => {
  const exists = await knex.schema.hasTable('t_circle');
  if (exists) {
    console.log(' * 核心数据库表已存在，跳过创建.');
    return;
  }

  await knex.schema
    .createTable('t_circle', (table) => {
      table.increments();
      table.string('name').notNullable();
    })
    .createTable('t_root_folder', (table) => {
      table.increments('id');
      table.string('name').notNullable().unique();
      table.text('path').notNullable().unique();
      table.integer('max_recursion_depth').notNullable().defaultTo(2);
    })
    .createTable('t_work', (table) => {
      table.increments();
      table.integer('root_folder_id').notNullable().references('id').inTable('t_root_folder').onUpdate('CASCADE').onDelete('RESTRICT');
      table.string('dir').notNullable();
      table.string('title').notNullable();
      table.integer('circle_id').notNullable();
      table.boolean('nsfw').notNullable().defaultTo(true);
      table.boolean('subtitle').notNullable().defaultTo(false);
      table.string('release');
      table.integer('dl_count');
      table.integer('price');
      table.integer('review_count');
      table.integer('rate_count');
      table.float('rate_average_2dp');
      table.text('rate_count_detail');
      table.text('rank');
      table.timestamp('update_time').defaultTo(knex.fn.now());
      table.timestamp('insert_time').defaultTo(knex.fn.now()); // 补全视图中引用的字段
      table.foreign('circle_id').references('id').inTable('t_circle').onUpdate('CASCADE').onDelete('CASCADE');
      table.index(['circle_id', 'release'], 't_work_index');
      table.index('root_folder_id', 'idx_t_work_root_folder_id');
      table.index(['update_time', 'id'], 'idx_t_work_update_time');
    })
    .createTable('t_tag', (table) => {
      table.increments();
      table.string('name').notNullable();
    })
    .createTable('t_tag_translation', (table) => {
      table.integer('id').notNullable();
      table.string('locale').notNullable();
      table.string('name').notNullable().defaultTo('');
      table.primary(['id', 'locale']);
    })
    .createTable('t_va', (table) => {
      table.increments('id');
      table.string('name').notNullable().unique();
    })
    .createTable('r_tag_work', (table) => {
      table.integer('tag_id').references('id').inTable('t_tag').onUpdate('CASCADE').onDelete('CASCADE');
      table.integer('work_id').references('id').inTable('t_work').onUpdate('CASCADE').onDelete('CASCADE');
      table.primary(['tag_id', 'work_id']);
      table.index(['work_id', 'tag_id'], 'idx_r_tag_work_work_id');
    })
    .createTable('r_va_work', (table) => {
      table.integer('va_id').references('id').inTable('t_va').onUpdate('CASCADE').onDelete('CASCADE');
      table.integer('work_id').references('id').inTable('t_work').onUpdate('CASCADE').onDelete('CASCADE');
      table.primary(['va_id', 'work_id']);
      table.index(['work_id', 'va_id'], 'idx_r_va_work_work_id');
    })
    .createTable('t_user', (table) => {
      table.string('name').primary();
      table.string('password').notNullable();
      table.string('group').notNullable();
      table.boolean('disabled').notNullable().defaultTo(false);
    })
    .createTable('t_review', (table) => {
      table.string('user_name').references('name').inTable('t_user').onUpdate('CASCADE').onDelete('CASCADE');
      table.integer('work_id').references('id').inTable('t_work').onUpdate('CASCADE').onDelete('CASCADE');
      table.integer('rating');
      table.string('review_text');
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      table.string('progress');
      table.primary(['user_name', 'work_id']);
    })
    .createTable('t_favourite', (table) => {
      table.string('user_name').notNullable().references('name').inTable('t_user').onDelete('CASCADE');
      table.string('field').notNullable();
      table.string('item_id').notNullable();
      table.primary(['user_name', 'field', 'item_id']);
    })
    .createTable('t_app_setting', (table) => {
      table.string('key').primary();
      table.text('value').notNullable();
      table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
    })
    .createTable('t_user_setting', (table) => {
      table.text('user_name').notNullable().references('name').inTable('t_user').onUpdate('CASCADE').onDelete('CASCADE');
      table.text('key').notNullable();
      table.text('value').notNullable();
      table.text('updated_at').notNullable().defaultTo(knex.fn.now());
      table.primary(['user_name', 'key']);
    })
    .createTable('t_scan_automation', (table) => {
      table.increments('id');
      table.string('type', 32).notNullable();
      table.string('cron_expression', 128).notNullable();
      table.boolean('enabled').notNullable().defaultTo(true);
      table.timestamp('last_triggered_at');
      table.string('last_trigger_status', 32);
      table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
      table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
      table.unique(
        ['type', 'cron_expression'],
        { indexName: 'idx_scan_automation_type_cron' }
      );
    });

  const settingRows = Object.entries(runtimeDefaults)
    .filter(([key]) => key !== 'rootFolders')
    .map(([key, value]) => ({
      key,
      value: JSON.stringify(value)
    }));
  if (settingRows.length > 0) {
    await knex('t_app_setting').insert(settingRows);
  }

  console.log(' * 成功构建核心数据库结构.');
};

const createHistoryTable = async () => {
  const exists = await knex.schema.hasTable('t_history');
  if (exists) return;

  await knex.schema.createTable('t_history', (table) => {
      table.integer('work_id').notNullable().references('id').inTable('t_work').onUpdate('CASCADE').onDelete('CASCADE');
      table.string('user_name').notNullable().references('name').inTable('t_user').onUpdate('CASCADE').onDelete('CASCADE');
      table.string('file_index').notNullable();
      table.string('file_name');
      table.integer('play_time');
      table.integer('total_time');
      table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());

      table.primary(['work_id', 'user_name']);
  });
  console.log(' * 成功构建历史记录表.');
};

const createView = async () => {
  await knex.raw('DROP VIEW IF EXISTS staticMetadata');

  const selectQuery = knex('t_work as w')
    .select(
      'w.id', 'w.title', 'w.circle_id',
      knex.raw('c.name AS circle_name'),
      'w.nsfw', 'w.subtitle', 'w.release', 'w.dl_count', 'w.price', 'w.review_count', 'w.rate_count',
      'w.rate_average_2dp', 'w.rate_count_detail', 'w.rank', 'w.insert_time', 'w.update_time',
      knex.raw(`(
        SELECT json_object('vas', json_group_array(json_object('id', v.id, 'name', v.name)))
        FROM r_va_work rv
        JOIN t_va v ON v.id = rv.va_id
        WHERE rv.work_id = w.id
      ) AS vaObj`),
      knex.raw(`(
        SELECT json_object('tags', json_group_array(json_object('id', t.id, 'name', t.name)))
        FROM r_tag_work rt
        JOIN t_tag t ON t.id = rt.tag_id
        WHERE rt.work_id = w.id
      ) AS tagObj`)
    )
    .join('t_circle as c', 'c.id', 'w.circle_id');

  await knex.raw(`CREATE VIEW staticMetadata AS ${selectQuery.toString()}`);
  console.log(' * 视图 staticMetadata 已同步.');
};

const initDatabase = async () => {
  try {
    console.log(`--- 开始初始化数据库 v${dbVersion} ---`);
    await createCoreTables();
    await createHistoryTable();
    await createView();
    console.log('--- 数据库初始化全部完成 ---');
  } catch (err) {
    console.error(' !!! 数据库初始化失败:', err);
    throw err;
  }
};

module.exports = { initDatabase };

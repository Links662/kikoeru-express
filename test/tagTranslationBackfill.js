// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const knexFactory = require('knex');

const {
  getMissingTagTranslationTargets,
  saveMissingTagTranslations
} = require('../database/db');

describe('tag translation backfill persistence', function () {
  let knex;

  beforeEach(async function () {
    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema
      .createTable('t_tag', table => {
        table.increments('id').primary();
        table.string('name').notNullable();
      })
      .createTable('t_tag_translation', table => {
        table.integer('id').notNullable();
        table.string('locale').notNullable();
        table.string('name').notNullable();
        table.primary(['id', 'locale']);
      })
      .createTable('t_work', table => {
        table.increments('id').primary();
        table.string('release');
      })
      .createTable('r_tag_work', table => {
        table.integer('tag_id').notNullable();
        table.integer('work_id').notNullable();
        table.primary(['tag_id', 'work_id']);
      });

    await knex('t_tag').insert([
      { id: 1, name: '待补齐' },
      { id: 2, name: '无作品' },
      { id: 3, name: '已有翻译' }
    ]);
    await knex('t_tag_translation').insert({
      id: 3,
      locale: 'zh-cn',
      name: '已有名称'
    });
    await knex('t_work').insert([
      { id: 100, release: '2020-01-01' },
      { id: 101, release: '2026-01-01' }
    ]);
    await knex('r_tag_work').insert([
      { tag_id: 1, work_id: 100 },
      { tag_id: 1, work_id: 101 },
      { tag_id: 3, work_id: 100 }
    ]);
  });

  afterEach(async function () {
    await knex.destroy();
  });

  it('selects the newest work for each tag that has no translations', async function () {
    expect(await getMissingTagTranslationTargets(knex)).to.deep.equal([
      { tagId: 1, workId: 101 },
      { tagId: 2, workId: null }
    ]);
  });

  it('inserts only missing translation rows and preserves existing names', async function () {
    const inserted = await saveMissingTagTranslations([
      { id: 1, locale: 'ja-jp', name: '日文名' },
      { id: 1, locale: 'zh-cn', name: '简体名' },
      { id: 3, locale: 'zh-cn', name: '不应覆盖' }
    ], knex);

    expect(inserted).to.equal(2);
    expect(await knex('t_tag_translation')
      .whereIn('id', [1, 3])
      .orderBy(['id', 'locale'])
      .select('id', 'locale', 'name'))
      .to.deep.equal([
        { id: 1, locale: 'ja-jp', name: '日文名' },
        { id: 1, locale: 'zh-cn', name: '简体名' },
        { id: 3, locale: 'zh-cn', name: '已有名称' }
      ]);
  });
});

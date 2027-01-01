// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const knexFactory = require('knex');

const db = require('../database/db');
const metadata = require('../routes/metadata');
const { applyWorkFilters, applyWorkConditions } = db;

const migrationPath = path.join(
  __dirname,
  '../db-migrations/20261018_make_t_work_nsfw_not_null.sql'
);

const exec = (db, sql) => new Promise((resolve, reject) => {
  db.exec(sql, err => err ? reject(err) : resolve());
});

const all = (db, sql) => new Promise((resolve, reject) => {
  db.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
});

const close = db => new Promise(resolve => db.close(resolve));

describe('work filters', function () {
  let knex;

  beforeEach(async function () {
    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema
      .createTable('staticMetadata', table => {
        table.integer('id');
        table.string('title');
        table.integer('circle_id');
        table.boolean('nsfw');
        table.boolean('subtitle');
      })
      .createTable('t_circle', table => {
        table.integer('id');
        table.string('name');
      })
      .createTable('t_tag', table => {
        table.integer('id');
        table.string('name');
      })
      .createTable('t_va', table => {
        table.increments('id');
        table.string('name');
      })
      .createTable('r_tag_work', table => {
        table.integer('tag_id');
        table.integer('work_id');
      })
      .createTable('r_va_work', table => {
        table.integer('va_id');
        table.integer('work_id');
      });

    await knex('t_circle').insert([
      { id: 1, name: 'circle one' },
      { id: 2, name: 'circle two' }
    ]);
    await knex('t_tag').insert([
      { id: 1, name: '睡眠' },
      { id: 2, name: 'asmr' },
      { id: 3, name: 'voice' }
    ]);
    await knex('t_va').insert([
      { id: 1, name: 'alice' },
      { id: 2, name: 'bob' }
    ]);
    await knex('staticMetadata').insert([
      { id: 1, title: 'Alpha sleep', circle_id: 1, nsfw: false, subtitle: false },
      { id: 2, title: 'Beta asmr', circle_id: 1, nsfw: false, subtitle: true },
      { id: 3, title: 'Gamma alice', circle_id: 2, nsfw: true, subtitle: true },
      { id: 4, title: 'Delta sleep 2', circle_id: 2, nsfw: true, subtitle: false }
    ]);
    await knex('r_tag_work').insert([
      { tag_id: 1, work_id: 1 },
      { tag_id: 2, work_id: 1 },
      { tag_id: 2, work_id: 2 },
      { tag_id: 3, work_id: 3 },
      { tag_id: 1, work_id: 4 },
      { tag_id: 3, work_id: 4 }
    ]);
    await knex('r_va_work').insert([
      { va_id: 1, work_id: 1 },
      { va_id: 2, work_id: 2 },
      { va_id: 1, work_id: 3 },
      { va_id: 2, work_id: 4 }
    ]);
  });

  afterEach(async function () {
    await knex.destroy();
  });

  const check = async (conditions, expected, filters = {}) => {
    const query = applyWorkFilters(knex('staticMetadata').select('id').orderBy('id'), filters);
    const rows = await applyWorkConditions(query, conditions);
    expect(rows.map(row => row.id), JSON.stringify({ conditions, filters })).to.deep.equal(expected);
  };

  it('applies optional age and subtitle filters independently or together', async function () {
    await check({}, [1, 2, 3, 4]);
    await check({}, [1, 2], { nsfw: false });
    await check({}, [3, 4], { nsfw: true });
    await check({}, [2, 3], { subtitle: true });
    await check({}, [3], { nsfw: true, subtitle: true });
  });

  it('unions IDs within each group without duplicating works', async function () {
    await check({ circleIds: [1, 2] }, [1, 2, 3, 4]);
    await check({ tagIds: [1, 2] }, [1, 2, 4]);
    await check({ vaIds: [1, 2] }, [1, 2, 3, 4]);
  });

  it('intersects groups, keywords and flags', async function () {
    await check({ circleIds: [1], tagIds: [2], vaIds: [1] }, [1]);
    await check({ keyword: 'sleep', circleIds: [2], vaIds: [2] }, [4]);
    await check({ tagIds: [1, 2] }, [2], { nsfw: false, subtitle: true });
  });

  it('searches names and treats digits inside text as text', async function () {
    await check({ keyword: 'sleep 2' }, [4]);
    await check({ keyword: 'circle two' }, [3, 4]);
    await check({ keyword: '睡眠' }, [1, 4]);
    await check({ keyword: 'alice' }, [1, 3]);
    await check({ keyword: '3' }, []);
    await check({ keyword: '第2弹' }, []);
  });

  it('matches full RJ numbers with or without a prefix', async function () {
    await check({ keyword: 'rj000003' }, [3]);
    await check({ keyword: '000003' }, [3]);
  });

  it('fuzzy searches 4-5 and 7 digit RJ fragments', async function () {
    await knex('staticMetadata').insert([
      { id: 1731224, title: 'Fuzzy RJ target', circle_id: 1, nsfw: false, subtitle: false },
      { id: 11731224, title: 'Another fuzzy RJ target', circle_id: 1, nsfw: false, subtitle: false },
      { id: 300650, title: 'Legacy RJ target', circle_id: 1, nsfw: false, subtitle: false },
      { id: 500, title: 'Episode 1731', circle_id: 1, nsfw: false, subtitle: false }
    ]);

    await check({ keyword: '1731' }, [1731224, 11731224]);
    await check({ keyword: 'RJ0173' }, [1731224]);
    await check({ keyword: 'RJ1731' }, []);
    await check({ keyword: '17312' }, [1731224, 11731224]);
    await check({ keyword: '1731224' }, [1731224, 11731224]);
    await check({ keyword: '3006' }, [300650]);
    await check({ keyword: '01731224' }, [1731224]);
    await check({ keyword: 'Episode 1731' }, [500]);
  });
});

describe('catalogue HTTP query naming', function () {
  it('accepts snake_case filters and rejects retired query names', async function () {
    const original = {
      getWorkConditionLabels: db.getWorkConditionLabels,
      getWorksByConditions: db.getWorksByConditions,
      getLabelsPage: db.getLabelsPage,
      getRecentWorkIds: db.getRecentWorkIds
    };
    let parsed;
    db.getWorkConditionLabels = async conditions => {
      parsed = conditions;
      return { circles: [], tags: [], vas: [] };
    };
    db.getWorksByConditions = () => { throw new Error('Invalid request reached work query'); };
    db.getLabelsPage = async options => ({ items: [{ id: 2, favourite: 1, count: 5 }], currentPage: options.page, totalCount: 1 });
    db.getRecentWorkIds = async () => new Map([['2', [42]]]);
    const app = express();
    app.use('/api', (req, res, next) => { req.user = { name: 'alice' }; next(); }, metadata);
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const url = `http://127.0.0.1:${server.address().port}/api`;
      for (const suffix of ['/works?order=release', '/work-filter-labels?circleIds=1', '/tags?sortBy=count']) {
        const response = await fetch(url + suffix);
        assert.equal(response.status, 400);
        await response.json();
      }
      assert.equal(parsed, undefined);
      const filters = await fetch(`${url}/work-filter-labels?circle_ids=1&tag_ids=2&va_ids=3`);
      assert.equal(filters.status, 200);
      await filters.json();
      assert.deepEqual(parsed, { circleIds: ['1'], tagIds: ['2'], vaIds: ['3'], keyword: '' });
      const labels = await fetch(`${url}/tags?sort_by=count`);
      assert.equal(labels.status, 200);
      const result = await labels.json();
      assert.deepEqual(result.items, [{ id: 2, favourite: true, count: 5, recent_works: [42] }]);
      assert.deepEqual(Object.keys(result.pagination).sort(), ['current_page', 'page_size', 'total_count']);
    } finally {
      Object.assign(db, original);
      await new Promise(resolve => server.close(resolve));
    }
  });
});

describe('t_work.nsfw NOT NULL migration', function () {
  let db;

  beforeEach(async function () {
    db = new sqlite3.Database(':memory:');

    await exec(db, `
      PRAGMA foreign_keys = ON;

      CREATE TABLE t_circle (
        id integer NOT NULL PRIMARY KEY AUTOINCREMENT,
        name varchar(255) NOT NULL
      );

      CREATE TABLE t_work (
        id integer NOT NULL PRIMARY KEY AUTOINCREMENT,
        root_folder varchar(255) NOT NULL,
        dir varchar(255) NOT NULL,
        title varchar(255) NOT NULL,
        circle_id integer NOT NULL,
        nsfw boolean,
        subtitle boolean NOT NULL DEFAULT 0,
        release varchar(255),
        dl_count integer,
        price integer,
        review_count integer,
        rate_count integer,
        rate_average_2dp float,
        rate_count_detail text,
        rank text,
        insert_time datetime DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (circle_id) REFERENCES t_circle (id) ON UPDATE CASCADE ON DELETE CASCADE
      );

      CREATE TABLE t_tag (
        id integer NOT NULL PRIMARY KEY AUTOINCREMENT,
        name varchar(255) NOT NULL
      );

      CREATE TABLE t_va (
        id varchar(255) NOT NULL PRIMARY KEY,
        name varchar(255) NOT NULL
      );

      CREATE TABLE r_tag_work (
        tag_id integer,
        work_id integer,
        PRIMARY KEY (tag_id, work_id),
        FOREIGN KEY (tag_id) REFERENCES t_tag (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (work_id) REFERENCES t_work (id) ON UPDATE CASCADE ON DELETE CASCADE
      );

      CREATE TABLE r_va_work (
        va_id varchar(255),
        work_id integer,
        PRIMARY KEY (va_id, work_id),
        FOREIGN KEY (va_id) REFERENCES t_va (id) ON UPDATE CASCADE ON DELETE CASCADE,
        FOREIGN KEY (work_id) REFERENCES t_work (id) ON UPDATE CASCADE ON DELETE CASCADE
      );

      CREATE INDEX t_work_index ON t_work (circle_id, release);

      INSERT INTO t_circle (id, name) VALUES (1, 'circle');
      INSERT INTO t_work (
        id, root_folder, dir, title, circle_id, nsfw, subtitle, release
      ) VALUES
        (1, 'root', 'dir1', 'unknown-age', 1, NULL, 0, '2020-01-01'),
        (2, 'root', 'dir2', 'all-ages', 1, 0, 1, '2020-01-02'),
        (3, 'root', 'dir3', 'r18', 1, 1, 0, '2020-01-03');
    `);
  });

  afterEach(async function () {
    await close(db);
  });

  it('backfills NULL as R18 and rebuilds t_work with a NOT NULL nsfw column', async function () {
    await exec(db, fs.readFileSync(migrationPath, 'utf8'));

    const columns = await all(db, 'PRAGMA table_info(t_work)');
    const nsfwColumn = columns.find(column => column.name === 'nsfw');

    expect(nsfwColumn.notnull).to.equal(1);
    expect(nsfwColumn.dflt_value).to.equal('1');

    const works = await all(db, 'SELECT id, nsfw, subtitle FROM t_work ORDER BY id');
    expect(works).to.deep.equal([
      { id: 1, nsfw: 1, subtitle: 0 },
      { id: 2, nsfw: 0, subtitle: 1 },
      { id: 3, nsfw: 1, subtitle: 0 }
    ]);

    const viewColumns = await all(db, 'PRAGMA table_info(staticMetadata)');
    const viewColumnNames = viewColumns.map(column => column.name);
    expect(viewColumnNames).to.include('circle_name');
    expect(viewColumnNames).to.include('subtitle');

    const foreignKeyErrors = await all(db, 'PRAGMA foreign_key_check');
    expect(foreignKeyErrors).to.deep.equal([]);

    await assert.rejects(exec(db, `
      INSERT INTO t_work (root_folder, dir, title, circle_id, nsfw)
      VALUES ('root', 'dir4', 'invalid', 1, NULL)
    `), /NOT NULL constraint failed: t_work.nsfw/);
  });
});

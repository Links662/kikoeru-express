const fs = require('fs');
const path = require('path');
const { config } = require('../config');

const databaseExist = fs.existsSync(path.join(config.databaseFolderDir, 'db.sqlite3'));

const connEnv = 'development';
const conn = require('./knexfile')[connEnv]
const knex = require('knex')(conn);

const TAG_LOCALES = Object.freeze(['ja-jp', 'zh-cn', 'zh-tw']);

const syncTagNamesFromTranslations = async (
  database = knex,
  language = config.tagLanguage
) => {
  const selectedLanguage = TAG_LOCALES.includes(language) ? language : 'zh-cn';
  return database('t_tag')
    .whereExists(function () {
      this.select(1)
        .from('t_tag_translation')
        .whereRaw('t_tag_translation.id = t_tag.id')
        .andWhere('locale', '=', selectedLanguage)
        .andWhere('name', '<>', '');
    })
    .update({
      name: database.raw(
        `(
        SELECT name
        FROM t_tag_translation
        WHERE t_tag_translation.id = t_tag.id
          AND locale = ?
          AND name <> ''
        LIMIT 1
      )`,
        [selectedLanguage]
      )
    });
};

/**
 * 给作品查询附加年龄分级和字幕筛选。
 * nsfw / subtitle 为 undefined 时表示不筛选。
 */
const applyWorkFilters = (query, { nsfw, subtitle } = {}) => {
  if (typeof nsfw === 'boolean') {
    query.where('nsfw', nsfw)
  }

  if (typeof subtitle === 'boolean') {
    query.where('subtitle', subtitle)
  }

  return query
}

// 路由按状态码处理错误，不依赖错误文案。
const httpError = (status, message) => Object.assign(new Error(message), { status });

/**
 * 按精确名称查找或创建声优，并返回数据库分配的短整数 ID。
 */
const getOrCreateVaId = async (trx, name) => {
  const vaName = typeof name === 'string' ? name : '';
  if (!vaName) return null;

  const existing = await trx('t_va')
    .select('id')
    .where('name', '=', vaName)
    .first();
  if (existing) return existing.id;

  try {
    const [id] = await trx('t_va').insert({ name: vaName });
    return id;
  } catch (error) {
    if (!error || !String(error.code).startsWith('SQLITE_CONSTRAINT')) throw error;
    const concurrent = await trx('t_va')
      .select('id')
      .where('name', '=', vaName)
      .first();
    return concurrent ? concurrent.id : null;
  }
};

/**
 * Takes a work metadata object and inserts it into the database.
 * @param {Object} work Work object.
 */
const insertWorkMetadata = (work, database = knex) => database.transaction(trx => trx.raw(
  trx('t_circle')
    .insert({
      id: work.circle.id,
      name: work.circle.name,
    }).toString().replace('insert', 'insert or ignore'),
)
  .then(() => trx('t_work')
    .insert({
      id: work.id,
      root_folder_id: work.rootFolderId,
      dir: work.dir,
      title: work.title,
      circle_id: work.circle.id,
      nsfw: work.nsfw,
      subtitle: Boolean(work.subtitle),
      release: work.release,

      dl_count: work.dl_count || 0,
      price: work.price || 0,
      review_count: work.review_count || 0,
      rate_count: work.rate_count || 0,
      rate_average_2dp: work.rate_average_2dp || 0,
      rate_count_detail: JSON.stringify(work.rate_count_detail || []),
      rank: work.rank ? JSON.stringify(work.rank) : null,
      update_time: knex.fn.now(),
      insert_time: knex.fn.now()
    }))
  .then(async () => {
    for (const tag of work.tags) {
      await trx.raw('INSERT OR IGNORE INTO t_tag(id, name) VALUES (?, ?)', [
        tag.id,
        tag.name
      ]);
      await trx('r_tag_work')
        .insert({
          tag_id: tag.id,
          work_id: work.id,
        });
    }

    for (const va of work.vas) {
      const vaId = await getOrCreateVaId(trx, va.name);
      if (vaId === null) continue;
      await trx.raw(
        trx('r_va_work')
          .insert({
            va_id: vaId,
            work_id: work.id,
          }).toString().replace('insert', 'insert or ignore'),
      );
    }

  }));

/**
 * 在现有事务内应用作品元数据更新。
 * @param {Object} trx Knex transaction.
 * @param {Object} work Work object.
 * @param {Object} options Update options.
 */
const applyWorkMetadataUpdate = async (trx, work, options = {}) => {
  const dynamicUpdate = {};
  if (work.dl_count !== undefined) dynamicUpdate.dl_count = work.dl_count;
  if (work.price !== undefined) dynamicUpdate.price = work.price;
  if (work.review_count !== undefined) dynamicUpdate.review_count = work.review_count;
  if (work.rate_count !== undefined) dynamicUpdate.rate_count = work.rate_count;
  if (work.rate_average_2dp !== undefined) dynamicUpdate.rate_average_2dp = work.rate_average_2dp;
  if (work.rate_count_detail !== undefined) {
    dynamicUpdate.rate_count_detail = JSON.stringify(work.rate_count_detail || []);
  }
  if (work.rank !== undefined) {
    dynamicUpdate.rank = work.rank ? JSON.stringify(work.rank) : null;
  }
  dynamicUpdate.update_time = options.updateTime || trx.fn.now();

  if (Object.keys(dynamicUpdate).length) {
    await trx('t_work')
      .where('id', '=', work.id)
      .update(dynamicUpdate);
  }

  await trx('r_va_work').where('work_id', work.id).del();
  for (const va of work.vas) {
    const vaId = await getOrCreateVaId(trx, va.name);
    if (vaId === null) continue;
    await trx.raw('INSERT OR IGNORE INTO r_va_work(va_id, work_id) VALUES (?, ?)', [vaId, work.id]);
  }

  // Rebuild the work's tag list from the current scrape.
  await trx('r_tag_work').where('work_id', work.id).del();
  for (const tag of work.tags) {
    await trx.raw('INSERT OR IGNORE INTO t_tag(id, name) VALUES (?, ?)', [
      tag.id,
      tag.name
    ]);
    await trx.raw('INSERT OR IGNORE INTO r_tag_work(tag_id, work_id) VALUES (?, ?)', [tag.id, work.id]);
  }

  const workUpdate = {
    nsfw: work.nsfw,
    title: work.title,
    release: work.release,
  };

  if (work.circle && work.circle.id !== undefined && work.circle.id !== null && work.circle.name) {
    await trx.raw('INSERT OR IGNORE INTO t_circle(id, name) VALUES (?, ?)', [
      work.circle.id,
      work.circle.name
    ]);
    await trx('t_circle')
      .where('id', '=', work.circle.id)
      .update({ name: work.circle.name });
    workUpdate.circle_id = work.circle.id;
  }

  await trx('t_work')
    .where('id', '=', work.id)
    .update(workUpdate);
};

/**
 * 更新音声的动态元数据。
 * @param {Object} work Work object.
 */
const updateWorkMetadata = (work, options = {}) => knex.transaction(
  trx => applyWorkMetadataUpdate(trx, work, options)
);

const deferWorkRefresh = (id, updateTime, database = knex) => database('t_work')
  .where('id', '=', id)
  .update({ update_time: updateTime });

const getWorksDueForMetadataScan = async ({
  batchSize,
  staleDays,
  now = Date.now()
} = {}, database = knex) => {
  const normalizedBatchSize = Math.max(1, Number(batchSize) || 1);
  const normalizedStaleDays = Math.max(0, Number(staleDays) || 0);
  const cutoff = new Date(
    now - normalizedStaleDays * 24 * 60 * 60 * 1000
  ).toISOString().replace('T', ' ').slice(0, 19);

  return database('t_work')
    .select('id')
    .where(function () {
      this.whereNull('update_time')
        .orWhere('update_time', '<=', cutoff);
    })
    .orderByRaw('CASE WHEN update_time IS NULL THEN 0 ELSE 1 END')
    .orderBy('update_time', 'asc')
    .orderBy('id', 'asc')
    .limit(normalizedBatchSize);
};

const updateWorkSubtitle = (id, subtitle) => knex('t_work')
  .where('id', '=', id)
  .update({
    subtitle: Boolean(subtitle)
  });


/**
 * Fetches metadata for a specific work id.
 * @param {Number} id Work identifier.
 * @param {String} username 'admin' or other usernames for current user
 */
const getWorkMetadata = async (id, username) => {
    const ratingSubQuery = knex('t_review')
    .select(['t_review.work_id', 't_review.rating', 't_review.review_text', 't_review.progress', knex.raw('strftime(\'%Y-%m-%d %H:%M:%S\', t_review.updated_at, \'localtime\') AS updated_at'), 't_review.user_name'])
    .join('t_work', 't_work.id', 't_review.work_id')
    .where('t_review.user_name', username).as('userrate');

    let query = () => knex('staticMetadata')
      .select(['staticMetadata.*', 'userrate.rating', 'userrate.review_text', 'userrate.progress', 'userrate.updated_at', 'userrate.user_name'])
      .leftJoin(ratingSubQuery, 'userrate.work_id', 'staticMetadata.id')
      .where('id', '=', id);

    const work = await query();
    if (work.length === 0) throw new Error(`There is no work with id ${id} in the database.`);
    return work;
};

/**
 * Tests if the given circle, tags and VAs are orphans and if so, removes them.
 * @param {*} trx Knex transaction object.
 * @param {*} circle Circle id to check.
 * @param {*} tags Array of tag ids to check.
 * @param {*} vas Array of VA ids to check.
 */
const cleanupOrphans = async (trx, circle, tags, vas)  => {
  const getCount = (tableName, colName, colValue) => new Promise((resolveCount, rejectCount) => {
    trx(tableName)
      .select(colName)
      .where(colName, '=', colValue)
      .count()
      .first()
      .then(res => res['count(*)'])
      .then(count => resolveCount(count))
      .catch(err => rejectCount(err));
  });

  const circleCount = await getCount('t_work', 'circle_id', circle);
  if (circleCount === 0) {
    await trx('t_circle')
      .del()
      .where('id', '=', circle);
  }

  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    const count = await getCount('r_tag_work', 'tag_id', tag);

    if (count === 0) {
      await trx('t_tag')
        .delete()
        .where('id', '=', tag);
    }
  }

  for (let i = 0; i < vas.length; i += 1) {
    const va = vas[i];
    const count = await getCount('r_va_work', 'va_id', va);

    if (count === 0) {
      await trx('t_va')
        .delete()
        .where('id', '=', va);
    }
  }
};

/**
 * 删除没有任何作品关联的标签、声优和社团，并清理它们的收藏记录。
 * 标签翻译独立保留，不随孤立标签删除。
 */
const cleanupOrphanEntities = async (trx) => {
  const orphanTagIds = await trx('t_tag as tag')
    .select('tag.id')
    .whereNotExists(function () {
      this.select(1)
        .from('r_tag_work as relation')
        .whereRaw('relation.tag_id = tag.id');
    })
    .pluck('tag.id');

  if (orphanTagIds.length > 0) {
    const stringIds = orphanTagIds.map(id => String(id));
    await trx('t_favourite')
      .where('field', '=', 'tag')
      .whereIn('item_id', stringIds)
      .del();
    await trx('t_tag').whereIn('id', orphanTagIds).del();
  }

  const orphanVaIds = await trx('t_va as va')
    .select('va.id')
    .whereNotExists(function () {
      this.select(1)
        .from('r_va_work as relation')
        .whereRaw('relation.va_id = va.id');
    })
    .pluck('va.id');

  if (orphanVaIds.length > 0) {
    const stringIds = orphanVaIds.map(id => String(id));
    await trx('t_favourite')
      .where('field', '=', 'va')
      .whereIn('item_id', stringIds)
      .del();
    await trx('t_va').whereIn('id', orphanVaIds).del();
  }

  const orphanCircleIds = await trx('t_circle as circle')
    .select('circle.id')
    .whereNotExists(function () {
      this.select(1)
        .from('t_work as work')
        .whereRaw('work.circle_id = circle.id');
    })
    .pluck('circle.id');

  if (orphanCircleIds.length > 0) {
    const stringIds = orphanCircleIds.map(id => String(id));
    await trx('t_favourite')
      .where('field', '=', 'circle')
      .whereIn('item_id', stringIds)
      .del();
    await trx('t_circle').whereIn('id', orphanCircleIds).del();
  }

  return {
    tagCount: orphanTagIds.length,
    circleCount: orphanCircleIds.length,
    vaCount: orphanVaIds.length
  };
};

/**
 * Removes a work and then its orphaned circles, tags & VAs from the database.
 * @param {number} id 作品 ID
 * @param {Object} trx 当前 Knex 事务
 */
const removeWork = async (id, trx) => {
    const circle = await trx('t_work').select('circle_id').where('id', '=', id).first();
    if (!circle) return;

    const tags = await trx('r_tag_work').select('tag_id').where('work_id', '=', id);
    const vas = await trx('r_va_work').select('va_id').where('work_id', '=', id);

    await trx('r_tag_work').del().where('work_id', '=', id);
    await trx('r_va_work').del().where('work_id', '=', id);
    await trx('t_review').del().where('work_id', '=', id);
    await trx('t_history').del().where('work_id', '=', id);
    await trx('t_work').del().where('id', '=', id);
    await cleanupOrphans(
      trx,
      circle.circle_id,
      tags.map(tag => tag.tag_id),
      vas.map(va => va.va_id),
    );
};

/**
 * 给作品查询附加社团、标签、声优和关键词条件。
 * 不同类别之间是 AND；同一类别中的多个 ID 是 OR。
 * 标签和声优使用关联子查询，避免多个 JOIN 产生重复作品。
 */
const applyWorkConditions = (query, {
  circleIds = [],
  tagIds = [],
  vaIds = [],
  keyword = ''
} = {}) => {
  if (circleIds.length) {
    query.whereIn('staticMetadata.circle_id', circleIds);
  }

  if (tagIds.length) {
    query.whereExists(function () {
      this.select(1)
        .from('r_tag_work')
        .whereRaw('r_tag_work.work_id = staticMetadata.id')
        .whereIn('r_tag_work.tag_id', tagIds);
    });
  }

  if (vaIds.length) {
    query.whereExists(function () {
      this.select(1)
        .from('r_va_work')
        .whereRaw('r_va_work.work_id = staticMetadata.id')
        .whereIn('r_va_work.va_id', vaIds);
    });
  }

  const normalizedKeyword = typeof keyword === 'string' ? keyword.trim() : '';
  if (!normalizedKeyword) return query;

  // 纯数字允许命中任意位置；带 RJ 前缀时只能从完整编号开头连续命中。
  const workIdMatch = normalizedKeyword.match(/^(rj)?(\d{1,8})$/i);
  if (workIdMatch) {
    const hasRJPrefix = Boolean(workIdMatch[1]);
    const workIdDigits = workIdMatch[2];
    if (workIdDigits.length >= 4) {
      return query.whereRaw(
        `(
          CASE
            WHEN staticMetadata.id < 1000000
              THEN 'RJ' || printf('%06d', staticMetadata.id)
            ELSE 'RJ' || printf('%08d', staticMetadata.id)
          END
        ) LIKE ?`,
        [hasRJPrefix ? `RJ${workIdDigits}%` : `%${workIdDigits}%`]
      );
    }
  }

  const pattern = `%${normalizedKeyword}%`;
  return query.where(function () {
    this.where('staticMetadata.title', 'like', pattern)
      .orWhereExists(function () {
        this.select(1)
          .from('t_circle')
          .whereRaw('t_circle.id = staticMetadata.circle_id')
          .andWhere('t_circle.name', 'like', pattern);
      })
      .orWhereExists(function () {
        this.select(1)
          .from('r_tag_work')
          .join('t_tag', 't_tag.id', 'r_tag_work.tag_id')
          .whereRaw('r_tag_work.work_id = staticMetadata.id')
          .andWhere('t_tag.name', 'like', pattern);
      })
      .orWhereExists(function () {
        this.select(1)
          .from('r_va_work')
          .join('t_va', 't_va.id', 'r_va_work.va_id')
          .whereRaw('r_va_work.work_id = staticMetadata.id')
          .andWhere('t_va.name', 'like', pattern);
      });
  });
};

/**
 * 同类条件取并集，不同类别取交集。
 * @param {Object} [filters]
 * @param {Array} [filters.circleIds]
 * @param {Array} [filters.tagIds]
 * @param {Array} [filters.vaIds]
 * @param {string} [filters.keyword]
 * @param {string} [filters.username] 附带该用户的评分、进度和短评
 * @param {boolean} [filters.nsfw]
 * @param {boolean} [filters.subtitle]
 */
const getWorksByConditions = ({
  circleIds = [],
  tagIds = [],
  vaIds = [],
  keyword = '',
  username,
  nsfw,
  subtitle
} = {}) => {
  let baseQuery = knex('staticMetadata').select('staticMetadata.*');

  if (username) {
    const userrate = knex('t_review')
      .select([
        'work_id',
        'rating',
        'review_text',
        'progress',
        knex.raw("strftime('%Y-%m-%d %H:%M:%S', updated_at, 'localtime') AS updated_at")
      ])
      .where('user_name', username)
      .as('userrate');

    baseQuery = baseQuery
      .leftJoin(userrate, 'userrate.work_id', 'staticMetadata.id')
      .select([
        'userrate.rating',
        'userrate.review_text',
        'userrate.progress',
        'userrate.updated_at'
      ]);
  }

  baseQuery = applyWorkFilters(baseQuery, { nsfw, subtitle });
  return applyWorkConditions(baseQuery, { circleIds, tagIds, vaIds, keyword });
};

/**
 * Resolve display names for selected filter IDs without loading every label.
 */
const getWorkConditionLabels = async ({ circleIds = [], tagIds = [], vaIds = [] } = {}) => {
  const [circles, tags, vas] = await Promise.all([
    circleIds.length
      ? knex('t_circle').select('id', 'name').whereIn('id', circleIds).orderBy('name')
      : [],
    tagIds.length
      ? knex('t_tag').select('id', 'name').whereIn('id', tagIds).orderBy('name')
      : [],
    vaIds.length
      ? knex('t_va').select('id', 'name').whereIn('id', vaIds).orderBy('name')
      : []
  ]);

  return { circles, tags, vas };
};

/**
 * 获取所有社团/标签/声优的元数据列表
 * @param {'circle'|'tag'|'va'} field
 */
const getLabels = (field) => {
  if (field === 'circle') {
    return knex('t_work')
      .join(`t_${field}`, `${field}_id`, '=', `t_${field}.id`)
      .select(`t_${field}.id`, 'name')
      .groupBy(`${field}_id`)
      .count(`${field}_id as count`);
  } else if (field === 'tag' || field === 'va') {
    return knex(`r_${field}_work`)
      .join(`t_${field}`, `${field}_id`, '=', 'id')
      .select('id', 'name')
      .groupBy(`${field}_id`)
      .count(`${field}_id as count`);
  }
};

const labelListSortFields = new Set(['favourite', 'name', 'count']);

/**
 * 分页获取社团、标签或声优列表。
 * 搜索和排序都在数据库完成，只返回当前页需要的数据。
 */
const getLabelsPage = async ({
  field,
  username,
  keyword = '',
  sortBy = 'favourite',
  sort = 'desc',
  page = 1,
  pageSize = 50,
  database = knex
} = {}) => {
  const validFields = ['circle', 'tag', 'va'];
  if (!validFields.includes(field)) throw new Error('无效的查询域');

  const orderField = labelListSortFields.has(sortBy) ? sortBy : 'favourite';
  const order = sort === 'asc' ? 'asc' : 'desc';
  const normalizedKeyword = typeof keyword === 'string' ? keyword.trim() : '';

  let query;
  if (field === 'circle') {
    query = database('t_work as w')
      .join('t_circle as item', 'w.circle_id', 'item.id')
      .select('item.id', 'item.name')
      .count('w.circle_id as count')
      .groupBy('item.id', 'item.name');
  } else {
    query = database(`r_${field}_work as relation`)
      .join(`t_${field} as item`, `relation.${field}_id`, 'item.id')
      .select('item.id', 'item.name')
      .count(`relation.${field}_id as count`)
      .groupBy('item.id', 'item.name');
  }

  query = query.select(
    database.raw(
      `CASE WHEN EXISTS (
        SELECT 1
        FROM t_favourite AS favourite
        WHERE favourite.user_name = ?
          AND favourite.field = ?
          AND favourite.item_id = CAST(item.id AS TEXT)
      ) THEN 1 ELSE 0 END AS favourite`,
      [username, field]
    )
  );

  if (normalizedKeyword) {
    query.where('item.name', 'like', `%${normalizedKeyword}%`);
  }

  const countResult = await database
    .from(query.clone().as('labels'))
    .count({ count: '*' });
  const totalCount = Number(countResult[0].count) || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
  const offset = (currentPage - 1) * pageSize;

  const items = await database
    .from(query.as('labels'))
    .select('*')
    .orderBy(orderField, order)
    .orderBy('name', 'asc')
    .orderBy('id', 'asc')
    .limit(pageSize)
    .offset(offset);

  return { items, totalCount, currentPage };
};

/**
 * 按 (id, locale) 更新 t_tag_translation，再按当前语言同步 t_tag 名称。
 */
const upsertTagCatalog = async (tags, database = knex) => {
  if (!Array.isArray(tags)) throw new Error('标签目录格式无效');

  const rows = tags
    .map(tag => ({
      id: Number(tag.id),
      locale: tag.locale,
      name: typeof tag.name === 'string' ? tag.name.trim() : ''
    }))
    .filter(tag => (
      Number.isInteger(tag.id) &&
      tag.id > 0 &&
      TAG_LOCALES.includes(tag.locale) &&
      tag.name
    ));
  const tagIds = [...new Set(rows.map(tag => tag.id))];
  const existingIds = new Set(
    (await database('t_tag_translation').distinct().whereIn('id', tagIds).pluck('id'))
      .map(Number)
  );
  const inserted = tagIds.filter(id => !existingIds.has(id)).length;
  const updated = tagIds.length - inserted;

  await database.transaction(async trx => {
    for (const tag of rows) {
      await trx('t_tag_translation')
        .insert(tag)
        .onConflict(['id', 'locale'])
        .merge(['name']);
    }
    await syncTagNamesFromTranslations(trx, config.tagLanguage);
  });

  return { inserted, updated };
};

/**
 * 返回完全缺少多语言翻译的标签，并为每个标签选择一个最近作品。
 * @returns {Promise<Array<{tagId: number, workId: number|null}>>}
 */
const getMissingTagTranslationTargets = async (database = knex) => {
  const rows = await database.raw(`
    SELECT
      tag.id AS tag_id,
      (
        SELECT relation.work_id
        FROM r_tag_work relation
        JOIN t_work work ON work.id = relation.work_id
        WHERE relation.tag_id = tag.id
        ORDER BY COALESCE(work.release, '') DESC, work.id DESC
        LIMIT 1
      ) AS work_id
    FROM t_tag tag
    WHERE NOT EXISTS (
      SELECT 1
      FROM t_tag_translation translation
      WHERE translation.id = tag.id
    )
    ORDER BY tag.id
  `);

  return rows.map(row => ({
    tagId: Number(row.tag_id),
    workId: row.work_id === null ? null : Number(row.work_id)
  }));
};

/**
 * 插入缺失的多语言标签行，已有 (id, locale) 不会被覆盖。
 * @param {Array<{id: number, locale: string, name: string}>} tags Translation rows.
 * @returns {Promise<number>} Inserted row count.
 */
const saveMissingTagTranslations = async (tags, database = knex) => {
  if (!Array.isArray(tags)) throw new Error('标签翻译格式无效');

  const rowsByKey = new Map();
  for (const tag of tags) {
    const id = Number(tag && tag.id);
    const name = typeof (tag && tag.name) === 'string' ? tag.name.trim() : '';
    const locale = tag && tag.locale;
    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      !TAG_LOCALES.includes(locale) ||
      !name
    ) {
      continue;
    }
    rowsByKey.set(`${id}:${locale}`, { id, locale, name });
  }
  const rows = [...rowsByKey.values()];
  if (rows.length === 0) return 0;

  const ids = [...new Set(rows.map(row => row.id))];
  const existing = new Set(
    (await database('t_tag_translation')
      .select('id', 'locale')
      .whereIn('id', ids))
      .map(row => `${row.id}:${row.locale}`)
  );
  const missingRows = rows.filter(row => !existing.has(`${row.id}:${row.locale}`));
  if (missingRows.length === 0) return 0;

  await database.transaction(async trx => {
    for (const row of missingRows) {
      await trx.raw(
        'INSERT OR IGNORE INTO t_tag_translation(id, locale, name) VALUES (?, ?, ?)',
        [row.id, row.locale, row.name]
      );
    }
  });

  return missingRows.length;
};

/**
 * 获取每个社团/标签/声优最近发售的若干作品 id（列表页展示 RJ 号用）
 * @param {String} field ['circle', 'tag', 'va'] 中的一个
 * @param {Number} limit 每个条目最多取多少条
 * @param {Array<String|Number>} itemIds 可选，仅查询这些条目
 * @returns {Promise<Map<String, Number[]>>} 键为条目 id（字符串），值为作品 id 数组，按发售日倒序
 */
const getRecentWorkIds = async (field = 'circle', limit = 10, itemIds) => {
  const validFields = ['circle', 'tag', 'va'];
  if (!validFields.includes(field)) throw new Error('无效的查询域');
  if (Array.isArray(itemIds) && itemIds.length === 0) return new Map();

  // 社团直接挂在 t_work 上，标签/声优需要走关系表
  const itemColumn = field === 'circle' ? 'w.circle_id' : `r.${field}_id`;
  const workSource = field === 'circle'
    ? 't_work w'
    : `t_work w JOIN r_${field}_work r ON r.work_id = w.id`;
  const itemFilter = Array.isArray(itemIds)
    ? `AND item_id IN (${itemIds.map(() => '?').join(', ')})`
    : '';

  const rows = await knex.raw(`
    WITH ranked AS (
      SELECT ${itemColumn} AS item_id, w.id AS work_id,
             ROW_NUMBER() OVER (PARTITION BY ${itemColumn} ORDER BY w.release DESC, w.id DESC) AS rn
      FROM ${workSource}
    )
    SELECT item_id, work_id
    FROM ranked
    WHERE rn <= ? ${itemFilter}
    ORDER BY item_id, rn
  `, [limit, ...(Array.isArray(itemIds) ? itemIds : [])]);

  const result = new Map();
  for (const row of rows) {
    const key = String(row.item_id);
    if (result.has(key) === false) result.set(key, []);
    result.get(key).push(row.work_id);
  }
  return result;
};

/**
 * 创建一个新用户
 * @param {Object} user User object.
 */
const createUser = user => knex.transaction(trx => trx('t_user')
  .where('name', '=', user.name)
  .first()
  .then((res) => {
    if (res) {
      throw httpError(403, `用户 ${user.name} 已存在.`);
    }
    return trx('t_user')
      .insert(user);
  }));

/**
 * 修改密码或用户组，降级时必须保留至少一名已启用的管理员。
 * @param {Object} changes 待修改字段
 * @param {String} changes.name 用户名
 * @param {String} [changes.password] 已哈希的新密码
 * @param {String} [changes.group] 新用户组
 */
const updateUser = async ({ name, password, group }, database = knex) => database.transaction(async (trx) => {
  const user = await trx('t_user')
    .select('name', 'group', 'disabled')
    .where('name', '=', name)
    .first();

  if (!user) {
    throw httpError(404, `用户 ${name} 不存在.`);
  }

  const nextGroup = group === undefined ? user.group : group;
  const groupChanged = nextGroup !== user.group;
  const passwordChanged = password !== undefined;

  if (groupChanged && user.name === 'admin') {
    throw httpError(403, '内置 admin 的用户组固定为管理员，不能修改.');
  }

  if (groupChanged && user.group === 'administrator' && user.disabled !== 1) {
    const enabledAdministrators = await countEnabledAdministrators(trx);
    if (enabledAdministrators <= 1) {
      throw httpError(403, '至少要保留一个已启用的管理员账号，不能降级最后一个管理员.');
    }
  }

  if (groupChanged || passwordChanged) {
    const changes = {};
    if (groupChanged) changes.group = nextGroup;
    if (passwordChanged) changes.password = password;

    await trx('t_user').where('name', '=', user.name).update(changes);
  }

  return {
    name: user.name,
    group: nextGroup,
    groupChanged,
    passwordChanged
  };
});

/**
 * 读取账号状态（不含密码哈希），用于鉴权中间件判断账号是否仍然可用
 * @param {String} name 用户名
 * @returns {Promise<Object|undefined>} { name, group, disabled }
 */
const getUserState = name => knex('t_user')
  .select('name', 'group', 'disabled')
  .where('name', '=', name)
  .first();

/**
 * 读取账号和密码哈希，只供“修改自己的密码”校验当前密码使用。
 * 不要在响应、日志或 Socket 事件中输出返回的 password 字段。
 * @param {String} name 用户名
 * @param {Object} [database] 可选的 knex 实例
 * @returns {Promise<Object|undefined>} { name, password, group, disabled }
 */
const getUserWithPassword = (name, database = knex) => database('t_user')
  .select('name', 'password', 'group', 'disabled')
  .where('name', '=', name)
  .first();

/**
 * 统计仍然启用的管理员数量
 * @param {Object} trx 可选的 knex 事务对象，默认走连接池
 */
const countEnabledAdministrators = (trx = knex) => trx('t_user')
  .where('group', '=', 'administrator')
  .andWhere('disabled', '=', 0)
  .count('* as count')
  .first()
  .then(res => Number(res.count));

/**
 * 禁用后鉴权会拒绝该账号的请求，但保留用户数据。内置 admin 也可禁用。
 * 必须保留至少一名已启用的管理员。
 * @param {String} name 用户名
 * @param {Boolean} disabled true 表示禁用
 */
const setUserDisabled = (name, disabled) => knex.transaction(async (trx) => {
  const user = await trx('t_user').select('name', 'group', 'disabled').where('name', '=', name).first();
  if (!user) {
    throw httpError(404, `用户 ${name} 不存在.`);
  }

  if (disabled && user.group === 'administrator' && user.disabled !== 1) {
    const enabledAdministrators = await countEnabledAdministrators(trx);
    if (enabledAdministrators <= 1) {
      throw httpError(403, '至少要保留一个已启用的管理员账号，不能禁用最后一个管理员.');
    }
  }

  const nextDisabled = disabled ? 1 : 0;
  if (user.disabled === nextDisabled) {
    return { name: user.name, disabled: nextDisabled, changed: false };
  }

  await trx('t_user').where('name', '=', user.name).update({ disabled: nextDisabled });

  return { name: user.name, disabled: nextDisabled, changed: true };
});

/**
 * 禁止删除内置 admin 或最后一名已启用的管理员。
 * 删除账号会级联删除其评语、收藏和历史记录。
 * @param {String[]} names 用户名列表
 */
const deleteUser = names => knex.transaction(async (trx) => {
  const uniqueNames = [...new Set(names)];

  if (uniqueNames.includes('admin')) {
    throw httpError(403, '不能删除内置的管理员账号，如需停用它请使用「禁用」.');
  }

  const users = await trx('t_user').select('name', 'group', 'disabled').whereIn('name', uniqueNames);
  if (users.length === 0) {
    throw httpError(404, '选中的账号不存在.');
  }

  const removedEnabledAdministrators = users
    .filter(user => user.group === 'administrator' && user.disabled !== 1)
    .length;

  if (removedEnabledAdministrators > 0) {
    const enabledAdministrators = await countEnabledAdministrators(trx);
    if (enabledAdministrators - removedEnabledAdministrators < 1) {
      throw httpError(403, '至少要保留一个已启用的管理员账号.');
    }
  }

  await trx('t_user').whereIn('name', uniqueNames).del();

  return { deleted: users.map(user => user.name) };
});


const updateUserReview = async (username, workId, rating, reviewText = '', progress = '', starOnly = true, progressOnly= false) => knex.transaction(async(trx) => {
    if (starOnly) {
      await trx.raw('UPDATE t_review SET rating = ?, updated_at = CURRENT_TIMESTAMP WHERE user_name = ? AND work_id = ?;', [rating, username, workId]);
      await trx.raw('INSERT OR IGNORE INTO t_review (user_name, work_id, rating) VALUES (?, ?, ?);', [username, workId, rating]);
    } else if (progressOnly) {
      await trx.raw('UPDATE t_review SET progress = ?, updated_at = CURRENT_TIMESTAMP WHERE user_name = ? AND work_id = ?;', [progress, username, workId]);
      await trx.raw('INSERT OR IGNORE INTO t_review (user_name, work_id, progress) VALUES (?, ?, ?);', [username, workId, progress]);
    } else {
      await trx.raw('UPDATE t_review SET rating = ?, review_text = ?, progress = ?, updated_at = CURRENT_TIMESTAMP WHERE user_name = ? AND work_id = ?;', [rating, reviewText, progress, username, workId]);
      await trx.raw('INSERT OR IGNORE INTO t_review (user_name, work_id, rating, review_text, progress) VALUES (?, ?, ?, ?, ?);', [username, workId, rating, reviewText, progress]);
    }

    return trx('t_review')
      .select([
        'rating',
        'review_text',
        'progress',
        trx.raw("strftime('%Y-%m-%d %H:%M:%S', updated_at, 'localtime') AS updated_at")
      ])
      .where({ user_name: username, work_id: workId })
      .first();
});

const updateUserReviewNote = (username, workId, reviewText, database = knex) => database.transaction(async trx => {
  const key = { user_name: username, work_id: workId };
  const changes = { review_text: reviewText, updated_at: trx.fn.now() };
  if (reviewText === '') {
    // 清空已有短评，但不要给没有记录的作品创建一条空记录。
    await trx('t_review').where(key).update(changes);
  } else {
    await trx('t_review')
      .insert({ ...key, review_text: reviewText })
      .onConflict(['user_name', 'work_id'])
      .merge(changes);
  }
  const record = await trx('t_review')
    .select('review_text', trx.raw("strftime('%Y-%m-%d %H:%M:%S', updated_at, 'localtime') AS updated_at"))
    .where(key)
    .first();
  return record || { review_text: '', updated_at: null };
});

const deleteUserReview = (username, workId) => knex.transaction(trx => trx('t_review')
  .where('user_name', '=', username)
  .andWhere('work_id', '=', workId)
  .del());

const REVIEW_SORT_COLUMNS = new Map([
  ['updated_at', 'userrate.updated_at'],
  ['rating', 'userrate.rating'],
  ['release', 'staticMetadata.release'],
  ['dl_count', 'staticMetadata.dl_count']
]);

const isReviewSortOrder = value => REVIEW_SORT_COLUMNS.has(value);

const getWorksWithReviews = async ({username = '', limit = 1000, offset = 0, orderBy = 'updated_at', sortOption = 'desc', filter} = {}, database = knex) => {
  const orderColumn = REVIEW_SORT_COLUMNS.get(orderBy);
  if (!orderColumn) throw httpError(400, '无效的收听进度排序方式');
  const ratingSubQuery = () => database('t_review')
    .select([
      'work_id',
      'rating',
      'review_text',
      'progress',
      'updated_at',
      'user_name'
    ])
    .where('user_name', username)
    .as('userrate');

  const baseQuery = () => database('staticMetadata')
    .select([
      'staticMetadata.*',
      'userrate.rating',
      'userrate.review_text',
      'userrate.progress',
      database.raw("strftime('%Y-%m-%d %H:%M:%S', userrate.updated_at, 'localtime') AS updated_at"),
      'userrate.user_name'
    ])
    .join(ratingSubQuery(), 'userrate.work_id', 'staticMetadata.id')
    .modify(qb => {
      if (filter) {
        qb.where('userrate.progress', filter);
      }
    });

  const totalCountQuery = baseQuery()
    .clearSelect()
    .count({ count: 'staticMetadata.id' });
  const totalCountResult = await totalCountQuery;
  const totalCount = Number(totalCountResult[0].count) || 0;

  const works = await baseQuery()
    .orderBy(orderColumn, sortOption)
    .orderBy('staticMetadata.id', 'asc')
    .limit(limit)
    .offset(offset);
  return { works, totalCount };
};

const getMetadata = ({field = 'circle', id} = {}) => {
  const validFields = ['circle', 'tag', 'va'];
  if (!validFields.includes(field)) throw new Error('无效的查询域');
  return knex(`t_${field}`)
    .select('*')
    .where('id', '=', id)
    .first()
}

/**
 * 获取某个用户对某类（社团/标签/声优）的收藏
 * @param {String} username 用户名
 * @param {String} field ['circle', 'tag', 'va'] 中的一个
 * @returns {Promise<Array>} [{ item_id }]
 */
const getFavourites = (username, field) => {
  const validFields = ['circle', 'tag', 'va'];
  if (!validFields.includes(field)) throw new Error('无效的查询域');
  return knex('t_favourite')
    .select('item_id')
    .where({ user_name: username, field: field });
}

/**
 * 设置某个用户对社团/标签/声优的收藏状态
 * @param {Object} options
 * @param {String} options.username 用户名
 * @param {String} options.field ['circle', 'tag', 'va'] 中的一个
 * @param {String|Number} options.id 收藏对象的 id
 * @param {Boolean} options.favourite 是否收藏
 * @returns {Promise<Boolean>} 收藏对象是否存在
 */
const setFavourite = async ({username, field = 'circle', id, favourite} = {}) => {
  const validFields = ['circle', 'tag', 'va'];
  if (!validFields.includes(field)) throw new Error('无效的查询域');

  // 对象不存在时不写入收藏，由调用方返回 404
  const target = await knex(`t_${field}`).where('id', '=', id).first();
  if (!target) return false;

  // 各实体 ID 均统一按字符串写入收藏表
  const itemId = String(id);

  if (favourite) {
    await knex.raw(
      'INSERT OR IGNORE INTO t_favourite (user_name, field, item_id) VALUES (?, ?, ?)',
      [username, field, itemId]
    );
  } else {
    await knex('t_favourite')
      .where({ user_name: username, field: field, item_id: itemId })
      .del();
  }

  return true;
}

const insertHistory = (username, workId, trackKey, fileName, playTime, totalTime, database = knex) =>
  database.transaction(async (trx) => {
    await trx.raw(`
      INSERT INTO t_history (user_name, work_id, file_index, file_name, play_time, total_time) 
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (work_id, user_name) 
      DO UPDATE SET 
        file_index = EXCLUDED.file_index,
        file_name = EXCLUDED.file_name,
        play_time = EXCLUDED.play_time,
        total_time = EXCLUDED.total_time,
        updated_at = CURRENT_TIMESTAMP
    `, [username, workId, trackKey, fileName, playTime, totalTime]);
  });

const historySelectColumns = [
  'h.user_name',
  'h.work_id',
  'h.file_index',
  'h.file_name',
  'h.play_time',
  'h.total_time',
  'h.updated_at',
  'w.nsfw'
];

const getHistoryByWorkId = (username, workId, trackKey, database = knex) => database('t_history as h')
  .join('t_work as w', 'w.id', 'h.work_id')
  .select(historySelectColumns)
  .where({ 'h.user_name': username, 'h.work_id': workId })
  .modify(query => {
    // 不限定曲目时读取此用户在该作品中最后播放的记录。
    if (trackKey !== undefined) query.where('h.file_index', trackKey);
  })
  .first();

const getWorkTrackLocation = (workId, database = knex) => database('t_work')
  .select('root_folder_id', 'dir')
  .where('id', workId)
  .first();

const getHistoryGroupByWorkId = async (username, limit = 100, database = knex) => {
  return database('t_history as h')
    .join('t_work as w', 'w.id', 'h.work_id')
    .select([...historySelectColumns])
    .where('h.user_name', username)
    .orderBy('h.updated_at', 'desc')
    .limit(limit);
}

const deleteHistoryByUserName = async (username) => knex.transaction(async(trx) => {
  await trx.raw(`DELETE FROM t_history WHERE user_name = ?`, [username])
  return
})

const mapScanAutomationRow = row => row && ({
  id: Number(row.id),
  type: row.type,
  cronExpression: row.cron_expression,
  enabled: Number(row.enabled) === 1,
  lastTriggeredAt: row.last_triggered_at || null,
  lastTriggerStatus: row.last_trigger_status || null,
  createdAt: row.created_at || null,
  updatedAt: row.updated_at || null
});

const getScanAutomations = async (database = knex) => {
  const rows = await database('t_scan_automation')
    .select(
      'id',
      'type',
      'cron_expression',
      'enabled',
      'last_triggered_at',
      'last_trigger_status',
      'created_at',
      'updated_at'
    )
    .orderBy('id', 'asc');
  return rows.map(mapScanAutomationRow);
};

const getScanAutomationById = async (id, database = knex) => {
  const row = await database('t_scan_automation')
    .where('id', '=', Number(id))
    .first();
  return mapScanAutomationRow(row) || null;
};

const createScanAutomation = async ({ type, cronExpression, enabled = true }, database = knex) => {
  const insertedIds = await database('t_scan_automation').insert({
    type,
    cron_expression: cronExpression,
    enabled: enabled ? 1 : 0,
    updated_at: database.fn.now()
  });
  return getScanAutomationById(Number(insertedIds[0]), database);
};

const updateScanAutomation = async (id, changes, database = knex) => {
  const update = {};
  if (Object.prototype.hasOwnProperty.call(changes, 'type')) {
    update.type = changes.type;
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'cronExpression')) {
    update.cron_expression = changes.cronExpression;
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'enabled')) {
    update.enabled = changes.enabled ? 1 : 0;
  }

  update.updated_at = database.fn.now();
  const changed = await database('t_scan_automation')
    .where('id', '=', Number(id))
    .update(update);
  if (!changed) return null;
  return getScanAutomationById(id, database);
};

const deleteScanAutomation = async (id, database = knex) => {
  const deleted = await database('t_scan_automation')
    .where('id', '=', Number(id))
    .del();
  return deleted > 0;
};

const updateScanAutomationTrigger = (id, { status, triggeredAt }, database = knex) => (
  database('t_scan_automation')
    .where('id', '=', Number(id))
    .update({
      last_trigger_status: status,
      last_triggered_at: triggeredAt,
      updated_at: database.fn.now()
    })
);

module.exports = {
  knex, httpError, applyWorkFilters, applyWorkConditions, insertWorkMetadata, getWorkMetadata, removeWork,
  cleanupOrphanEntities,
  getWorksByConditions, getWorkConditionLabels,
  applyWorkMetadataUpdate, updateWorkMetadata, deferWorkRefresh,
  getWorksDueForMetadataScan,
  upsertTagCatalog,
  getMissingTagTranslationTargets,
  saveMissingTagTranslations,
  syncTagNamesFromTranslations,
  updateWorkSubtitle,
  getLabels, getLabelsPage, getMetadata, getFavourites, setFavourite,
  getRecentWorkIds,
  createUser, updateUser, deleteUser,
  getUserState, getUserWithPassword, setUserDisabled,
  isReviewSortOrder, getWorksWithReviews, updateUserReview, updateUserReviewNote, deleteUserReview,
  insertHistory, getHistoryByWorkId, getHistoryGroupByWorkId, deleteHistoryByUserName, getWorkTrackLocation,
  getScanAutomations, getScanAutomationById, createScanAutomation,
  updateScanAutomation, deleteScanAutomation, updateScanAutomationTrigger,
  databaseExist
};

const knexFactory = require('knex');

module.exports = async function createMetadataDb() {
  const knex = knexFactory({
    client: 'sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true
  });

  await knex.schema
    .createTable('t_circle', table => {
      table.increments('id').primary();
      table.string('name').notNullable();
    })
    .createTable('t_work', table => {
      table.increments('id').primary();
      table.integer('root_folder_id').notNullable();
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
      table.timestamp('insert_time').defaultTo(knex.fn.now());
    })
    .createTable('t_tag', table => {
      table.increments('id').primary();
      table.string('name').notNullable();
    })
    .createTable('t_va', table => {
      table.increments('id').primary();
      table.string('name').notNullable().unique();
    })
    .createTable('r_tag_work', table => {
      table.integer('tag_id');
      table.integer('work_id');
      table.primary(['tag_id', 'work_id']);
    })
    .createTable('r_va_work', table => {
      table.integer('va_id');
      table.integer('work_id');
      table.primary(['va_id', 'work_id']);
    });
  return knex;
};

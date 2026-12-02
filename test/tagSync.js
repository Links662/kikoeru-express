// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const { createTagScan } = require('../filesystem/scanner/tagSync');
const { assertScanTaskSummary } = require('../filesystem/scanner/contracts');

describe('tag synchronization', function () {
  const createOutput = () => {
    const logs = [];
    return {
      logs,
      main: (message, options) => logs.push({ message, options })
    };
  };

  it('synchronizes the catalog before filling missing translations', async function () {
    const calls = [];
    const saved = [];
    const output = createOutput();
    const run = createTagScan({
      assertWorker: () => calls.push('assert-worker'),
      scrapeCatalog: async () => {
        calls.push('catalog');
        return [{ id: 1, locale: 'ja-jp', name: '日文名' }];
      },
      upsertCatalog: async () => {
        calls.push('upsert-catalog');
        return { inserted: 2, updated: 3 };
      },
      getMissingTargets: async () => {
        calls.push('targets');
        return [
          { tagId: 10, workId: 100 },
          { tagId: 11, workId: 100 },
          { tagId: 12, workId: null }
        ];
      },
      scrapeWorkTranslations: async (workId, tagIds) => {
        calls.push(['scrape-work', workId, tagIds]);
        return [{ id: 10, locale: 'ja-jp', name: '补齐标签' }];
      },
      saveMissingTranslations: async (translations) => {
        calls.push('save-translations');
        saved.push(...translations);
        return translations.length;
      },
      output
    });

    const summary = assertScanTaskSummary('tags', await run());

    expect(calls).to.deep.equal([
      'assert-worker',
      'catalog',
      'upsert-catalog',
      'targets',
      ['scrape-work', 100, [10, 11]],
      'save-translations'
    ]);
    expect(saved).to.deep.equal([
      { id: 10, locale: 'ja-jp', name: '补齐标签' }
    ]);
    expect(output.logs.some(log => log.message.includes('[RJ000100]')))
      .to.equal(true);
    expect(output.logs.some(log => log.message.includes('没有关联作品'))
      && output.logs.some(log => log.message.includes('12')))
      .to.equal(true);
    expect(output.logs.some(log => log.message.includes('补齐 1 个标签: 10')))
      .to.equal(true);
    expect(summary.stages).to.deep.equal([
      { stage: 'tags', succeeded: 5, skipped: 0, failed: 0, pending: 0 },
      { stage: 'tagTranslations', succeeded: 1, skipped: 1, failed: 1, pending: 0 }
    ]);
  });

  it('marks unprocessed tags as pending when DLsite blocks the backfill', async function () {
    const output = createOutput();
    const run = createTagScan({
      assertWorker: () => {},
      scrapeCatalog: async () => [],
      upsertCatalog: async () => ({ inserted: 0, updated: 0 }),
      getMissingTargets: async () => [
        { tagId: 10, workId: 100 },
        { tagId: 11, workId: 101 }
      ],
      scrapeWorkTranslations: async () => {
        throw Object.assign(new Error('blocked'), { isDlsiteBlocked: true });
      },
      saveMissingTranslations: async () => 0,
      output
    });

    const summary = await run();

    expect(summary.stages[1]).to.deep.equal({
      stage: 'tagTranslations',
      succeeded: 0,
      skipped: 0,
      failed: 0,
      pending: 2
    });
    expect(output.logs.some(log => log.options && log.options.level === 'warn'))
      .to.equal(true);
    expect(output.logs.some(log => log.message.includes('剩余 2 个标签')))
      .to.equal(true);
  });
});

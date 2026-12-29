'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function startServer() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) && file !== path.join(root, 'index.html')) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(file, (err, bytes) => {
      if (err) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    });
  });
  return new Promise(resolve => server.listen(4173, '127.0.0.1', () => resolve(server)));
}

async function readState(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('midad_app_data_v2') || '{}'));
}

async function fillModal(page, values) {
  for (const [key, value] of Object.entries(values)) {
    const field = page.locator('#mf_' + key);
    const tag = await field.evaluate(el => el.tagName);
    if (tag === 'SELECT') await field.selectOption(value);
    else await field.fill(String(value));
  }
  await page.locator('#modalSubmit').click();
  await page.waitForTimeout(100);
}

async function openTab(page, name) {
  await page.locator('[data-story-tab="' + name + '"]').click();
  await page.waitForFunction(n => {
    const panel = document.getElementById('storyTab-' + n);
    return !!panel && panel.style.display !== 'none';
  }, name);
}

async function openTrash(page) {
  await page.locator('#mobileNav [data-view="more"]').click();
  await page.locator('#view-more [data-go="trash"]').click();
  await page.waitForFunction(() => document.querySelector('#view-trash')?.classList.contains('active'));
}

async function openSettings(page) {
  await page.locator('#mobileNav [data-view="more"]').click();
  await page.locator('#view-more [data-go="settings"]').click();
  await page.waitForFunction(() => document.querySelector('#view-settings')?.classList.contains('active'));
}

(async () => {
  const server = await startServer();
  let browser;
  const pageErrors = [];
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => {
      if (!localStorage.getItem('midad_app_data_v2')) {
        localStorage.setItem('midad_app_data_v2', JSON.stringify({
          tasks: [], ideas: [], stories: [], drafts: [], words: [],
          journals: {}, reflections: {}, characters: [], chapters: [],
          worldNotes: [], quotes: [], dailyWords: {}, dailyGoal: 500,
          theme: 'light', features: { autoBackup: true, continuityChecker: true }
        }));
      }
    });
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('dialog', dialog => dialog.accept());

    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'load' });
    assert.equal(await page.title(), 'مِداد 4.8 — مساحة الكتابة والحياة');
    assert.equal(await page.locator('#storyWorkType').count(), 1, 'Work type selector must exist');
    assert.equal(await page.locator('#editorFindPanel48').count(), 1, 'Editor find/replace UI must exist');
    console.log('PASS: application boots and 4.8 controls are present');

    await page.locator('#mobileNav [data-view="stories"]').click();
    await page.locator('#storyTitle').fill('QA Project');
    await page.locator('#storyWorkType').selectOption('قصة قصيرة');
    await page.locator('#storyGenre').selectOption('نفسي');
    await page.locator('#storySummary').fill('مشروع اختبار آلي لوظائف مِداد.');
    await page.locator('#storyTheme').fill('الذاكرة والاستعادة');
    await page.locator('#addStory').click();
    await page.waitForFunction(() => document.querySelector('#storyWorkspace')?.style.display !== 'none');
    assert.equal(await page.locator('#workspaceTitle').textContent(), 'QA Project');

    await openTab(page, 'chapters');
    await page.locator('#addChapter').click();
    await fillModal(page, {
      title: 'QA Chapter', order: '1', goal: '900', status: 'مخطط',
      outline: 'فصل لإنجاز اختبار الحفظ والربط.'
    });

    await openTab(page, 'characters');
    await page.locator('#addCharacter').click();
    await fillModal(page, {
      name: 'QA Character', age: '19', role: 'بطل',
      appearance: 'شعر داكن', personality: 'هادئ ومتردد',
      desire: 'معرفة الحقيقة', fear: 'الفقد',
      secret: 'لا شيء', backstory: 'اختبار', arc: 'يتغير',
      relationships: 'مرتبط بشخصية الاختبار'
    });

    await openTab(page, 'world');
    await page.locator('#addWorldNote').click();
    await fillModal(page, {
      title: 'QA Place', type: 'مكان',
      description: 'مكان اختباري', details: 'تفاصيل محفوظة'
    });

    await openTab(page, 'scenes');
    await page.locator('#addScene').click();
    await fillModal(page, {
      title: 'QA Scene', purpose: 'اختبار وظيفة المشهد',
      want: 'الوصول إلى نتيجة', obstacle: 'لا يوجد',
      change: 'حفظ المشهد', sensory: 'ضوء خافت'
    });

    await openTab(page, 'continuity');
    await page.locator('#addContinuityFact').click();
    await fillModal(page, {
      subject: 'QA Character', kind: 'العمر',
      value: '19 عاماً', note: 'حقيقة اختبارية'
    });

    await openTab(page, 'timeline');
    await page.locator('#addTimeline48').click();
    await fillModal(page, {
      title: 'QA Event', date: '2026-12-01',
      kind: 'حدث رئيسي', description: 'حدث زمني اختباري'
    });

    await openTab(page, 'relationships');
    await page.locator('#addRelationship48').click();
    await fillModal(page, {
      from: 'QA Character', to: 'شخصية ثانية',
      kind: 'صداقة', description: 'علاقة اختبارية'
    });

    await openTab(page, 'manuscripts');
    await page.locator('#newProjectDraft48').click();
    await page.locator('#draftTitle').fill('QA Manuscript');
    await page.locator('#draftBody').fill('أكتب بيتاً هادئاً. أكتب بيتاً آخر.');
    await page.locator('#toggleEditorFind48').click();
    await page.locator('#editorFindText48').fill('بيت');
    await page.locator('#editorReplaceText48').fill('منزل');
    await page.locator('#replaceAll48').click();
    await page.waitForTimeout(1000);

    let state = await readState(page);
    const projectId = state.stories[0]?.id;
    assert.ok(projectId, 'Project should be persisted');
    assert.equal(state.stories[0].workType, 'قصة قصيرة');
    assert.equal(state.stories[0].genre, 'نفسي');
    assert.equal(state.chapters.length, 1);
    assert.equal(state.characters.length, 1);
    assert.equal(state.worldNotes.length, 1);
    assert.equal(state.scenes.length, 1);
    assert.equal(state.continuityFacts.length, 1);
    assert.equal(state.timelineEvents.length, 1);
    assert.equal(state.storyRelationships.length, 1);
    const manuscript = state.drafts.find(d => d.title === 'QA Manuscript');
    assert.ok(manuscript && manuscript.body.includes('منزل') && !manuscript.body.includes('بيت'));
    console.log('PASS: project, chapters, characters, world, scenes, continuity, timeline, relationships, manuscript and replace-all persist');

    // Keep a project manuscript active while deleting its project: the editor must switch safely.
    await page.locator('#mobileNav [data-view="stories"]').click();
    await page.locator('#backStories').click();
    await page.locator('#storyList [data-delete-story]').click();
    await page.waitForFunction(() => {
      const value = JSON.parse(localStorage.getItem('midad_app_data_v2') || '{}');
      return value.stories?.length === 0 && value.trash?.some(x => x.type === 'project');
    });
    state = await readState(page);
    assert.ok(state.drafts.length >= 1 && state.drafts.every(d => !d.storyId),
      'Active project drafts must leave the editor data and a safe standalone draft must remain');
    assert.ok(await page.locator('#draftBody').inputValue() === '',
      'Editor must not keep showing a deleted manuscript');
    console.log('PASS: deleting an active project safely moves all linked content and resets the editor');

    await openTrash(page);
    await page.locator('[data-trash-restore48]').first().click();
    state = await readState(page);
    assert.equal(state.stories.length, 1);
    assert.equal(state.chapters.length, 1);
    assert.equal(state.characters.length, 1);
    assert.equal(state.worldNotes.length, 1);
    assert.equal(state.scenes.length, 1);
    assert.equal(state.continuityFacts.length, 1);
    assert.equal(state.timelineEvents.length, 1);
    assert.equal(state.storyRelationships.length, 1);
    assert.ok(state.drafts.some(d => d.title === 'QA Manuscript'));
    console.log('PASS: restoring a project restores all linked records and drafts');

    await page.locator('#mobileNav [data-view="stories"]').click();
    await page.locator('#storyList [data-open-story]').click();
    await openTab(page, 'chapters');
    const chapterId = (await readState(page)).chapters[0].id;
    await page.locator('#chapterList [data-chapter-delete]').click();
    state = await readState(page);
    assert.equal(state.chapters.length, 0);
    assert.ok(state.drafts.some(d => d.chapterId === ''), 'Deleting a chapter should preserve its draft but unlink it');
    await openTrash(page);
    await page.locator('[data-trash-restore48]').first().click();
    state = await readState(page);
    assert.equal(state.chapters.length, 1);
    assert.equal(state.chapters[0].id, chapterId);
    const chapterDraft = state.drafts.find(d => d.id === state.chapters[0].draftId);
    assert.equal(chapterDraft?.chapterId, chapterId);
    console.log('PASS: deleting and restoring a chapter preserves and repairs its draft association');

    await page.locator('#mobileNav [data-view="stories"]').click();
    await page.locator('#backStories').click();
    await page.locator('#storyList [data-open-story]').click();
    await openTab(page, 'manuscripts');
    const linkDraftId = (await readState(page)).drafts.find(d => d.chapterId === chapterId)?.id;
    assert.ok(linkDraftId, 'Linked chapter draft should exist');
    await page.locator('#projectManuscripts48 [data-open-project-draft48="' + linkDraftId + '"]').click();
    await page.locator('#deleteDraft').click();
    state = await readState(page);
    assert.ok(state.trash.some(x => x.type === 'draft'));
    await openTrash(page);
    await page.locator('[data-trash-restore48]').first().click();
    state = await readState(page);
    const restoredDraft = state.drafts.find(d => d.id === linkDraftId);
    assert.equal(restoredDraft?.chapterId, chapterId);
    assert.equal(state.chapters.find(c => c.id === chapterId)?.draftId, linkDraftId);
    console.log('PASS: deleting and restoring a linked draft restores the chapter link');

    await page.reload({ waitUntil: 'load' });
    state = await readState(page);
    assert.equal(state.stories.length, 1, 'Project should survive reload');
    assert.equal(state.chapters.length, 1, 'Chapter should survive reload');
    console.log('PASS: local data survives a full reload');

    // Export a valid backup, then import a changed copy to exercise pre-import recovery.
    await openSettings(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#exportSettings').click()
    ]);
    const exportedPath = await download.path();
    const backup = JSON.parse(await fs.promises.readFile(exportedPath, 'utf8'));
    assert.equal(backup.format, 'midad-backup');
    assert.equal(backup.version, 2);
    assert.equal(backup.appVersion, '4.8');

    backup.data.tasks = [{ id: 'qa-import-marker', title: 'Imported marker' }];
    const importBuffer = Buffer.from(JSON.stringify(backup, null, 2), 'utf8');
    const importLoad = page.waitForEvent('load');
    await page.locator('#importFile').setInputFiles({
      name: 'midad-qa-import.json',
      mimeType: 'application/json',
      buffer: importBuffer
    });
    await importLoad;
    state = await readState(page);
    assert.equal(state.tasks[0]?.id, 'qa-import-marker');
    console.log('PASS: export envelope is valid and a valid backup can be imported');

    await openSettings(page);
    const restoreLoad = page.waitForEvent('load');
    await page.locator('#restorePreImport48').click();
    await restoreLoad;
    state = await readState(page);
    assert.ok(!state.tasks.some(t => t.id === 'qa-import-marker'),
      'Pre-import recovery should restore the data that existed before importing');
    assert.equal(state.stories.length, 1);
    console.log('PASS: pre-import recovery restores the previous data set');

    assert.deepEqual(pageErrors, [], 'No uncaught JavaScript errors should occur');
    console.log('PASS: no uncaught browser JavaScript errors');

    // A separate clean browser profile verifies old project migration without touching the main test profile.
    const legacyContext = await browser.newContext({ serviceWorkers: 'block' });
    await legacyContext.addInitScript(() => {
      if (!localStorage.getItem('midad_app_data_v2')) {
        localStorage.setItem('midad_app_data_v2', JSON.stringify({
          tasks: [], ideas: [], drafts: [], stories: [
            { id: 'legacy-short', title: 'Legacy short story', genre: 'قصة قصيرة' },
            { id: 'legacy-genre', title: 'Legacy psychological work', genre: 'نفسي' }
          ]
        }));
      }
    });
    const legacyPage = await legacyContext.newPage();
    const legacyErrors = [];
    legacyPage.on('pageerror', error => legacyErrors.push(error.message));
    await legacyPage.goto('http://127.0.0.1:4173/', { waitUntil: 'load' });
    const legacy = await readState(legacyPage);
    assert.equal(legacy.stories[0].workType, 'قصة قصيرة');
    assert.equal(legacy.stories[0].genre, 'غير محدد');
    assert.equal(legacy.stories[1].workType, 'قصة قصيرة');
    assert.equal(legacy.stories[1].genre, 'نفسي');
    assert.equal(legacy.stories[1].workTypeNeedsReview, true);
    assert.deepEqual(legacyErrors, []);
    await legacyContext.close();
    console.log('PASS: legacy project migration preserves old genre data and flags ambiguous work types');

    await context.close();
    console.log('ALL MIDAD BROWSER QA TESTS PASSED');
  } catch (error) {
    console.error('MIDAD BROWSER QA FAILED');
    console.error(error && error.stack ? error.stack : error);
    if (pageErrors.length) console.error('Browser page errors:', pageErrors);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
  }
})();

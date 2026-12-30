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
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function startServer() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    let relative = pathname.replace(/^\/+/, '');
    if (!relative || relative.endsWith('/')) relative += 'index.html';
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(file, (error, bytes) => {
      if (error) {
        res.writeHead(404).end('Not found: ' + relative);
        return;
      }
      res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(bytes);
    });
  });
  return new Promise(resolve => server.listen(4174, '127.0.0.1', () => resolve(server)));
}

async function readNotebook(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('mushaghibi-study', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('whiteboards', 'readonly');
      const get = tx.objectStore('whiteboards').get('main');
      get.onsuccess = () => { resolve(get.result || null); db.close(); };
      get.onerror = () => { reject(get.error); db.close(); };
    };
  }));
}

(async () => {
  const server = await startServer();
  let browser;
  const errors = [];
  let workerCalls = 0;
  let invalidQuizAnswer = false;
  const whiteboardPayloads = [];
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 }
    });

    await context.addInitScript(() => {
      localStorage.setItem('mushaghibi.study.v1', JSON.stringify({
        materials: [], cards: [], notes: [], tasks: [], posts: [], sessions: [],
        settings: {
          name: 'اختبار آلي',
          endpoint: 'http://127.0.0.1:4174/mock-worker',
          workerToken: 'qa-token',
          dark: false
        },
        xp: 0, lastStudy: '', streak: 0
      }));
    });

    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept('نص تجريبي'));
    await page.route('http://127.0.0.1:4174/mock-worker', async route => {
      workerCalls++;
      const payload = route.request().postDataJSON();
      let reply;
      if (payload.mode === 'whiteboard') {
        whiteboardPayloads.push(payload);
        reply = JSON.stringify({
          speech: 'لاحظت خطأ في ترتيب الخطوات. ابدأ بعزل المتغير ثم عوّض بالقيمة.',
          steps: [
            { speech: 'أولاً، لاحظ موضع الخطأ في ترتيب الخطوات.', elements: [{ type: 'text', x: 8, y: 9, text: 'راجع ترتيب الخطوات', color: '#d84f4f', size: 25 }] },
            { speech: 'ثانياً، اعزل المتغير ثم عوّض بالقيمة.', elements: [{ type: 'arrow', x: 20, y: 30, x2: 45, y2: 48, color: '#2878c7' }] }
          ]
        });
      } else if (payload.mode === 'flashcards') {
        reply = JSON.stringify({ cards: [
          { front: 'ما الفكرة الرئيسية؟', back: 'الفكرة الرئيسية من النص التجريبي.' },
          { front: 'ما المصطلح المهم؟', back: 'المصطلح المهم كما ورد في المادة.' }
        ] });
      } else if (payload.mode === 'quiz') {
        reply = JSON.stringify({ questions: [
          { question: 'أي خيار يمثل الفكرة الواردة؟', options: ['الإجابة الصحيحة', 'خيار آخر', 'خيار ثالث', 'خيار رابع'], answer: invalidQuizAnswer ? null : 0, answerText: 'نص قد يتعارض مع الخيار المحدد', explanation: 'هذا شرح اختباري.' },
          { question: 'سؤال ثانٍ؟', options: ['أ', 'ب', 'ج', 'د'], answer: 1, answerText: 'ب', explanation: 'تفسير اختباري.' }
        ] });
      } else {
        reply = 'رد اختباري من المعلّم.';
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reply })
      });
    });

    await page.goto('http://127.0.0.1:4174/study/index.html', { waitUntil: 'load' });
    assert.match(await page.title(), /مشاغبي/);
    assert.equal(await page.locator('[data-view="whiteboard"]').count(), 2, 'whiteboard navigation should be available on desktop and mobile');
    console.log('PASS: study app loads and whiteboard navigation is present');

    await page.locator('#mobileNav [data-view="whiteboard"]').click();
    await page.waitForFunction(() => !!document.querySelector('#studyBoard') && document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 1 من 1'));
    await page.waitForFunction(() => document.querySelector('#boardStatus')?.textContent.includes('تم تحميل السبورة'));
    await page.locator('[data-lesson-action="pen"]').click();
    assert.equal(await page.locator('[data-lesson-action="pen"]').textContent(), '↖', 'the pen control should switch to pan mode');
    await page.locator('[data-lesson-action="pen"]').click();
    assert.equal(await page.locator('[data-lesson-action="pen"]').textContent(), '✎', 'the pen control should return to draw mode');
    const canvas = page.locator('#studyBoard');
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + 28, box.y + 35);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + 95, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    let notebook = await readNotebook(page);
    assert.equal(notebook.pages.length, 1);
    assert.ok(notebook.pages[0].items.length >= 1, 'drawing should be saved');

    await page.locator('[data-lesson-action="mute"]').click();
    await page.locator('#boardQuestion').fill('راجع خطوات الحل المرسومة.');
    const lessonImage = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 16; c.height = 12; const x = c.getContext('2d'); x.fillStyle = '#f4c45a'; x.fillRect(0,0,16,12); return c.toDataURL('image/png'); });
    await page.locator('#lessonFiles').setInputFiles({ name: 'lesson-photo.png', mimeType: 'image/png', buffer: Buffer.from(lessonImage.split(',')[1], 'base64') });
    await page.waitForFunction(() => document.querySelectorAll('#wb-attachments .wb-file-chip').length === 1);
    const whiteboardResponsePromise = page.waitForResponse(response => response.url().includes('/mock-worker') && response.request().method() === 'POST');
    await page.locator('[data-board-action="ask"]').click();
    const whiteboardResponse = await whiteboardResponsePromise;
    assert.equal(whiteboardResponse.status(), 200, 'whiteboard request should receive a successful AI response');
    await page.waitForFunction(() => { const text = document.querySelector('#boardResponse')?.textContent || ''; return text.includes('أولاً، لاحظ') || text.includes('تعذر إكمال الدرس'); });
    const firstLessonResponse = await page.locator('#boardResponse').textContent();
    assert.match(firstLessonResponse, /أولاً، لاحظ/, 'the step-by-step tutor should begin rendering the first explanation step: ' + firstLessonResponse);
    assert.equal(whiteboardPayloads[0].images.length, 2, 'board snapshot and attached photo should be sent together');
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().totalSteps === 2);
    await page.locator('[data-lesson-action="speed"]').click();
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().rate), 1.25);
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().muted), true);
    await page.locator('[data-lesson-action="pause"]').click();
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().paused), true);
    await page.locator('[data-lesson-action="next-step"]').click();
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().stepIndex), 1);
    await page.locator('[data-lesson-action="replay"]').click();
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().stepIndex), 0, 'replay should restore the first explanation step');
    await page.waitForFunction(async () => {
      const request = indexedDB.open('mushaghibi-study', 1);
      const db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
      const value = await new Promise(resolve => {
        const get = db.transaction('whiteboards', 'readonly').objectStore('whiteboards').get('main');
        get.onsuccess = () => resolve(get.result);
      });
      db.close();
      return value && value.pages[0].items.some(item => item.kind === 'shape');
    });
    console.log('PASS: pen drawing, image attachment, step-by-step tutor and audio controls');

    await page.locator('[data-board-action="newPage"]').click();
    await page.waitForFunction(() => document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 2 من 2'));
    const sourceImage = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 16; c.height = 12;
      const cx = c.getContext('2d');
      cx.fillStyle = '#f3c46d'; cx.fillRect(0, 0, 16, 12);
      cx.fillStyle = '#225e63'; cx.fillRect(4, 3, 8, 6);
      return c.toDataURL('image/png');
    });
    const imageBuffer = Buffer.from(sourceImage.split(',')[1], 'base64');
    await page.locator('#boardAttachment').setInputFiles({
      name: 'board-background.png',
      mimeType: 'image/png',
      buffer: imageBuffer
    });
    await page.waitForFunction(async () => {
      const archive = await window.MushaghibiLesson.exportHistory();
      return archive.some(record => record.title.includes('راجع خطوات الحل') && record.boardData.pages.length === 2 && !!record.boardData.pages[1].backgroundData);
    });
    await page.waitForFunction(async () => {
      const r = indexedDB.open('mushaghibi-study', 1);
      const db = await new Promise(resolve => { r.onsuccess = () => resolve(r.result); });
      const value = await new Promise(resolve => {
        const g = db.transaction('whiteboards', 'readonly').objectStore('whiteboards').get('main');
        g.onsuccess = () => resolve(g.result);
      });
      db.close();
      return value && value.pages[1] && value.pages[1].backgroundData && value.pages[1].backgroundData.startsWith('data:image/jpeg');
    });
    await page.reload({ waitUntil: 'load' });
    await page.locator('#mobileNav [data-view="whiteboard"]').click();
    await page.waitForFunction(() => document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 2 من 2'));
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().title.includes('راجع خطوات الحل'));
    notebook = await readNotebook(page);
    assert.equal(notebook.pages.length, 2, 'multiple pages should persist across reload');
    assert.ok(notebook.pages[0].items.some(item => item.kind === 'shape'), 'AI annotation should persist');
    assert.ok(notebook.pages[1].backgroundData, 'image background should persist');
    await page.locator('[data-lesson-action="history"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#wb-history-list [data-lesson-action="open-board"]').length >= 1);
    await page.locator('#wb-history-list [data-lesson-action="open-board"]').first().click();
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().openingBoard === true);
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().openingBoard === false && document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 2 من 2'));
    assert.match(await page.locator('#boardPageLabel').textContent(), /صفحة 2 من 2/, 'opening the original archived lesson should restore both pages before starting a new board');
    await page.locator('[data-lesson-action="new-board"]').first().click();
    await page.waitForFunction(() => document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 1 من 1'));
    await page.locator('[data-lesson-action="history"]').first().click();
    await page.locator('#wb-history-search').fill('راجع خطوات الحل');
    await page.waitForFunction(() => document.querySelectorAll('#wb-history-list [data-lesson-action="open-board"]').length >= 1);
    const beforeReopenArchive = await page.evaluate(async () => { const record = (await window.MushaghibiLesson.exportHistory()).find(r => r.title.includes('راجع خطوات الحل')); return { pages: record?.boardData?.pages?.length, pageIndex: record?.boardData?.pageIndex }; });
    assert.equal(beforeReopenArchive.pages, 2, 'creating a new board must not overwrite the previous lesson archive: ' + JSON.stringify(beforeReopenArchive));
    await page.locator('#wb-history-list [data-lesson-action="open-board"]').first().click();
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().openingBoard === true);
    await page.waitForFunction(() => window.MushaghibiLesson?.getState().openingBoard === false && document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 2 من 2'));
    const reopenedBoardState = await page.evaluate(async () => ({ label: document.querySelector('#boardPageLabel')?.textContent, archive: (await window.MushaghibiLesson.exportHistory()).find(r => r.title.includes('راجع خطوات الحل'))?.boardData }));
    assert.match(reopenedBoardState.label || '', /صفحة 2 من 2/, 'opening an archived lesson should resume on its latest page; current label: ' + reopenedBoardState.label + ', archived index: ' + (reopenedBoardState.archive && reopenedBoardState.archive.pageIndex) + ', page count: ' + (reopenedBoardState.archive && reopenedBoardState.archive.pages.length));
    assert.equal(await page.evaluate(() => window.MushaghibiLesson.getState().totalSteps), 2, 'saved lesson archive should retain its step sequence');
    console.log('PASS: saved lesson history can be reopened after reload and supports new boards');
    console.log('PASS: notebook pages and attached image background survive reload');

    await page.locator('[data-board-action="prevPage"]').click();
    await page.waitForFunction(() => document.querySelector('#boardPageLabel')?.textContent.includes('صفحة 1 من 2'));
    await page.locator('#mobileNav [data-view="materials"]').click();
    await page.locator('#fileInput').setInputFiles({
      name: 'lesson.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('الذرة تتكون من نواة تحتوي على بروتونات ونيوترونات. تتحرك الإلكترونات حول النواة في مستويات طاقة مختلفة. يزداد عدد البروتونات بزيادة العدد الذري.', 'utf8')
    });
    await page.waitForSelector('.file-row strong');
    await page.locator('.file-row [data-action="openMaterial"]').click();
    await page.locator('#modalBody [data-action="generateCards"]').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('mushaghibi.study.v1')).cards.length >= 2);
    console.log('PASS: text upload extraction and AI-generated flashcards');

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('.sidebar [data-view="quiz"]').click();
    await page.locator('#quizMaterial').selectOption({ label: 'lesson.txt' });
    await page.locator('[data-action="startQuiz"]').click();
    await page.waitForFunction(() => document.querySelector('.quiz-question')?.textContent.includes('أي خيار'));
    await page.locator('input[name="quizOption"][value="0"]').check();
    await page.locator('[data-action="revealAnswer"]').click();
    assert.match(await page.locator('#quizAnswer').textContent(), /الإجابة الصحيحة/);
    await page.locator('[data-action="nextQuestion"]').click();
    assert.match(await page.locator('.quiz-question').textContent(), /سؤال ثانٍ/);
    console.log('PASS: generated quiz, answer reveal, score selection and next question');
    await page.locator('[data-action="revealAnswer"]').click();
    await page.locator('[data-action="nextQuestion"]').click();
    await page.locator('.modal-close').click();

    invalidQuizAnswer = true;
    await page.locator('.sidebar [data-view="quiz"]').click();
    await page.locator('#quizMaterial').selectOption({ label: 'lesson.txt' });
    await page.locator('[data-action="startQuiz"]').click();
    await page.waitForFunction(() => document.querySelector('.quiz-question')?.textContent.includes('سؤال مراجعة 1'));
    assert.equal(await page.locator('input[name="quizOption"]').count(), 0, 'an invalid AI answer must fall back to open questions instead of scoring a guessed option');
    invalidQuizAnswer = false;
    console.log('PASS: malformed AI quiz answers fall back to unscored review questions');

    await page.locator('.sidebar [data-view="plan"]').click();
    const exam = new Date();
    exam.setDate(exam.getDate() + 3);
    const examDate = [exam.getFullYear(), String(exam.getMonth() + 1).padStart(2, '0'), String(exam.getDate()).padStart(2, '0')].join('-');
    await page.locator('#planForm input[name="examDate"]').fill(examDate);
    await page.locator('#planForm textarea[name="topics"]').fill('الفصل الأول\nالفصل الثاني\nالفصل الثالث\nالفصل الرابع');
    await page.locator('#planForm button[type="submit"]').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('mushaghibi.study.v1')).tasks.length >= 4);
    const taskTitles = await page.evaluate(() => JSON.parse(localStorage.getItem('mushaghibi.study.v1')).tasks.map(t => t.title));
    assert.ok(taskTitles.includes('الفصل الأول') && taskTitles.includes('الفصل الرابع'));
    console.log('PASS: study plan distributes distinct topics over the exam period');

    await page.locator('.sidebar [data-view="settings"]').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-action="exportData"]').click();
    const download = await Promise.race([downloadPromise, page.waitForTimeout(3000).then(() => null)]);
    assert.ok(download, 'backup export should trigger download');
    const backupPath = await download.path();
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    assert.equal(backup.settings.workerToken, undefined, 'backup must not export AI access token');
    assert.ok(backup.whiteboard && backup.whiteboard.pages.length === 2, 'backup must include all whiteboard pages and backgrounds');
    await page.evaluate(() => window.MushaghibiBoard.reset());
    await page.locator('#backupInput').setInputFiles(backupPath);
    await page.waitForFunction(async () => {
      const r = indexedDB.open('mushaghibi-study', 1);
      const db = await new Promise(resolve => { r.onsuccess = () => resolve(r.result); });
      const value = await new Promise(resolve => {
        const g = db.transaction('whiteboards', 'readonly').objectStore('whiteboards').get('main');
        g.onsuccess = () => resolve(g.result);
      });
      db.close();
      return value && value.pages.length === 2 && !!value.pages[1].backgroundData;
    });
    const restoredToken = await page.evaluate(() => JSON.parse(localStorage.getItem('mushaghibi.study.v1')).settings.workerToken);
    assert.equal(restoredToken, 'qa-token', 'restoring backup must preserve the current AI token');
    console.log('PASS: backup excludes access token and restores all whiteboard pages');

    assert.equal(workerCalls >= 3, true, 'mock AI worker should receive whiteboard, cards and quiz requests');
    assert.deepEqual(errors, [], 'browser should not report uncaught page errors');
    console.log('PASS: no uncaught browser errors');

    const recoveryContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await recoveryContext.addInitScript(() => {
      localStorage.setItem('mushaghibi.study.v1', JSON.stringify({ materials: null, cards: {}, notes: 'broken', tasks: null, settings: 'invalid' }));
    });
    const recoveryPage = await recoveryContext.newPage();
    const recoveryErrors = [];
    recoveryPage.on('pageerror', error => recoveryErrors.push(error.message));
    await recoveryPage.goto('http://127.0.0.1:4174/study/index.html', { waitUntil: 'load' });
    assert.match(await recoveryPage.locator('#viewContent').textContent(), /نظرة عامة/);
    assert.deepEqual(recoveryErrors, [], 'invalid local state must recover without crashing the app');
    console.log('PASS: malformed local state is normalized and the app recovers');
    await recoveryPage.locator('#mobileNav [data-view="whiteboard"]').click();
    await recoveryPage.waitForFunction(() => document.querySelector('#boardStatus')?.textContent.includes('تم تحميل السبورة'));
    await recoveryPage.evaluate(async () => window.MushaghibiBoard.importData({
      pages: [null, { id: 'hostile-page', title: 'بيانات اختبار', backgroundData: 'javascript:alert(1)', items: [
        { kind: 'shape', type: 'script', text: '<img src=x onerror=alert(1)>' },
        { kind: 'stroke', tool: 'unknown', width: 9999, points: [{ x: 999999, y: -100 }] }
      ] }], pageIndex: 0
    }));
    const sanitizedBoard = await readNotebook(recoveryPage);
    assert.equal(sanitizedBoard.pages[0].items.length, 1, 'unsafe board items should be discarded');
    assert.equal(sanitizedBoard.pages[0].items[0].tool, 'pen', 'unknown drawing tools should be normalized');
    assert.equal(sanitizedBoard.pages[0].items[0].points[0].x, 1400, 'board coordinates should be clamped');
    assert.equal(sanitizedBoard.pages[0].backgroundData, null, 'non-image board backgrounds should be discarded');
    await recoveryPage.evaluate(async () => { await window.MushaghibiLesson.clearHistory(); await window.MushaghibiBoard.reset(); });
    await recoveryPage.locator('[data-lesson-action="history"]').first().click();
    await recoveryPage.waitForFunction(() => document.querySelector('#wb-history-list')?.textContent.includes('ما عندك دروس محفوظة'));
    assert.equal(await recoveryPage.evaluate(async () => (await window.MushaghibiLesson.exportHistory()).length), 0, 'clear history must remove archived lessons');
    console.log('PASS: clearing lesson history removes archived boards without recreating a blank record');
    console.log('PASS: imported whiteboard data is sanitized before storage');
    await recoveryContext.close();

    const storageContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const storagePage = await storageContext.newPage();
    storagePage.on('pageerror', error => errors.push(error.message));
    await storagePage.goto('http://127.0.0.1:4174/study/index.html', { waitUntil: 'load' });
    await storagePage.locator('#mobileNav [data-view="materials"]').click();
    for (let i = 0; i < 6; i++) {
      await storagePage.locator('#fileInput').setInputFiles({
        name: 'storage-test-' + i + '.txt', mimeType: 'text/plain', buffer: Buffer.from('x'.repeat(180000))
      });
      if (i < 5) await storagePage.waitForFunction(expected => JSON.parse(localStorage.getItem('mushaghibi.study.v1') || '{}').materials?.length === expected, i + 1);
      else await storagePage.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('900 ألف حرف'));
    }
    const storageState = await storagePage.evaluate(() => JSON.parse(localStorage.getItem('mushaghibi.study.v1')));
    assert.equal(storageState.materials.length, 5, 'the sixth file should be rejected at the aggregate text limit');
    assert.equal(storageState.materials.reduce((sum, item) => sum + item.text.length, 0), 900000);
    assert.deepEqual(errors, [], 'storage boundary handling must not create browser errors');
    console.log('PASS: cumulative material storage limit prevents quota overflow');
    await storageContext.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})();
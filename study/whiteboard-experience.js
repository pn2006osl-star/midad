(function () {
  "use strict";
  const board = window.MushaghibiBoard;
  if (!board) return;
  const DB_NAME = "mushaghibi-board-lessons";
  const STORE = "lessons";
  const MAX_HISTORY = 12;
  const MAX_BYTES = 24 * 1024 * 1024;
  const MAX_BOARD_BYTES = 6 * 1024 * 1024;
  const MAX_FILES = 3;
  const MAX_IMAGE_CHARS = 105000;
  const rates = [1, 1.25, 1.5, 0.75];

  let dbPromise, active = { id: newId(), title: "درس جديد", messages: [] };
  let attachments = [], steps = [], stepIndex = -1, rate = 1, muted = false, paused = false, drawingMode = true, openingBoard = false;
  let utterance = null, silentTimer = null, saveTimer = null, recognition = null, wiredRoot = null, savingArchive = false, suppressNextBoardChange = false;

  function newId() { return "lesson-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]); }
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("تعذر فتح سجل الدروس."));
    });
    return dbPromise;
  }
  async function allRecords() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || []).sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
      request.onerror = () => reject(request.error);
    });
  }
  async function put(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("تعذر حفظ الدرس."));
    });
  }
  async function remove(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  function compactBoard(data) {
    const copy = JSON.parse(JSON.stringify(data));
    if (!Array.isArray(copy.pages) || !copy.pages.length) throw new Error("السبورة فارغة.");
    if (copy.pages.length > 8) {
      const skip = copy.pages.length - 8;
      copy.pages = copy.pages.slice(-8);
      copy.pageIndex = Math.max(0, Math.min(7, Number(copy.pageIndex || 0) - skip));
    }
    while (JSON.stringify(copy).length > MAX_BOARD_BYTES && copy.pages.length > 1) {
      copy.pages.shift();
      copy.pageIndex = Math.max(0, Number(copy.pageIndex || 0) - 1);
    }
    if (JSON.stringify(copy).length > MAX_BOARD_BYTES) throw new Error("حجم الدرس أكبر من حد الأرشفة. صدّره PDF.");
    return copy;
  }
  async function enforceLimits() {
    const records = await allRecords();
    let size = records.reduce((n, r) => n + JSON.stringify(r).length, 0);
    const removeIds = [];
    for (let i = records.length - 1; i >= 0 && (records.length - removeIds.length > MAX_HISTORY || size > MAX_BYTES); i--) {
      if (records[i].id === active.id) continue;
      removeIds.push(records[i].id);
      size -= JSON.stringify(records[i]).length;
    }
    for (const id of removeIds) await remove(id);
  }
  async function saveActive() {
    savingArchive = true;
    let data;
    try { data = compactBoard(await board.exportData()); } finally { savingArchive = false; }
    const record = {
      id: active.id, title: String(active.title || "درس بدون عنوان").slice(0, 110),
      prompt: String(active.prompt || "").slice(0, 700),
      summary: String(active.summary || "").slice(0, 1800),
      steps: (active.steps || steps || []).slice(0, 8).map(s => ({ speech: String(s.speech || "").slice(0, 2400), elements: Array.isArray(s.elements) ? s.elements.slice(0, 8) : [] })),
      updatedAt: Date.now(),
      messages: (active.messages || []).slice(-16).map(m => ({ role: m.role === "assistant" ? "assistant" : "user", text: String(m.text || "").slice(0, 5000) })),
      boardData: data
    };
    await put(record);
    try { localStorage.setItem("mushaghibi-active-lesson-id", active.id); } catch (_) {}
    const status = document.getElementById("wb-save-state");
    if (status) status.textContent = "حُفظ هذا الدرس";
    await enforceLimits();
  }
  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveActive().catch(error => {
      const status = document.getElementById("wb-save-state");
      if (status) status.textContent = "تعذّر الحفظ: " + error.message;
    }), 120);
  }
  function updateTitle() {
    const node = document.getElementById("wb-board-title");
    if (node) node.textContent = active.title || "درس جديد";
  }
  function renderFiles() {
    const root = document.getElementById("wb-attachments");
    if (!root) return;
    root.innerHTML = attachments.map((f, i) =>
      '<span class="wb-file-chip"><span>📎 ' + esc(f.name) + '</span><button data-lesson-action="remove-file" data-index="' + i + '" aria-label="إزالة المرفق">×</button></span>'
    ).join("");
  }
  function updateControls() {
    const pause = document.querySelector('[data-lesson-action="pause"]');
    const mute = document.querySelector('[data-lesson-action="mute"]');
    const speed = document.getElementById("wb-speed");
    const count = document.getElementById("wb-step-count");
    const bar = document.getElementById("wb-progress-bar");
    const prev = document.querySelector('[data-lesson-action="prev-step"]');
    const replay = document.querySelector('[data-lesson-action="replay"]');
    if (replay) replay.disabled = !steps.length;
    const next = document.querySelector('[data-lesson-action="next-step"]');
    if (pause) pause.textContent = paused ? "▶ متابعة" : "Ⅱ إيقاف مؤقت";
    if (mute) mute.textContent = muted ? "🔇 الصوت مكتوم" : "🔊 الصوت يعمل";
    if (speed) speed.textContent = rate + "×";
    if (count) count.textContent = steps.length ? "الخطوة " + (stepIndex + 1) + " من " + steps.length : "بانتظار سؤالك";
    if (bar) bar.style.width = steps.length ? ((stepIndex + 1) / steps.length * 100) + "%" : "0%";
    if (prev) prev.disabled = !steps.length || stepIndex <= 0;
    if (next) next.disabled = !steps.length || stepIndex >= steps.length - 1;
  }
  function setNarration(text) {
    const node = document.getElementById("boardResponse");
    if (node) node.textContent = String(text || "");
  }
  function cancelSpeech() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearTimeout(silentTimer);
    utterance = null;
  }
  function speakCurrent() {
    const step = steps[stepIndex];
    if (!step || paused) return;
    const text = String(step.speech || "").trim();
    if (!text) { silentTimer = setTimeout(nextStep, 650); return; }
    if (muted) return;
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      silentTimer = setTimeout(nextStep, Math.max(1600, Math.min(6500, text.length * 40)));
      return;
    }
    utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ar-IQ";
    utterance.rate = rate;
    utterance.onend = () => { if (!paused && stepIndex < steps.length - 1) nextStep(); else finishLesson(); };
    utterance.onerror = () => { if (!paused && stepIndex < steps.length - 1) nextStep(); else finishLesson(); };
    window.speechSynthesis.speak(utterance);
  }
  function showStep(index, speak) {
    if (!steps.length) return;
    stepIndex = Math.max(0, Math.min(steps.length - 1, index));
    cancelSpeech();
    paused = false;
    const step = steps[stepIndex];
    if (board.clearAI) board.clearAI();
    const shapes = Array.isArray(step.elements) ? step.elements : [];
    if (shapes.length) board.drawAI(shapes);
    setNarration(step.speech || "أُضيفت خطوة مرئية إلى السبورة.");
    updateControls();
    const status = document.getElementById("boardStatus");
    if (status) status.textContent = "شرح الخطوة " + (stepIndex + 1) + " من " + steps.length;
    if (speak) speakCurrent();
    saveActive().catch(() => {});
  }
  function nextStep() {
    if (stepIndex < steps.length - 1) showStep(stepIndex + 1, true);
    else finishLesson();
  }
  function finishLesson() {
    cancelSpeech();
    paused = false;
    updateControls();
    const status = document.getElementById("boardStatus");
    if (status) status.textContent = "انتهى الشرح. اكتب سؤال متابعة أو اطلب توضيح خطوة.";
    saveActive().catch(() => {});
  }
  function startLesson(response) {
    const result = response && typeof response === "object" ? response : {};
    let source = Array.isArray(result.steps) ? result.steps : [];
    if (!source.length) source = [{ speech: result.speech || result.explanation || "أعد المعلّم شرح المسألة.", elements: result.elements || result.shapes || [] }];
    steps = source.slice(0, 8).map(s => ({
      speech: String(s && (s.speech || s.explanation) || "").slice(0, 2400),
      elements: Array.isArray(s && (s.elements || s.shapes)) ? (s.elements || s.shapes).slice(0, 8) : []
    }));
    stepIndex = 0;
    active.summary = steps.map(s => s.speech).join("\n").slice(0, 1800);
    active.steps = steps;
    showStep(0, true);
    saveActive().catch(() => {});
  }
  function togglePause() {
    if (!steps.length) return;
    paused = !paused;
    if ("speechSynthesis" in window) {
      if (paused) window.speechSynthesis.pause();
      else if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      else speakCurrent();
    } else if (!paused) speakCurrent();
    clearTimeout(silentTimer);
    updateControls();
  }
  function toggleMute() {
    muted = !muted;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearTimeout(silentTimer);
    if (!paused && steps.length) speakCurrent();
    updateControls();
  }
  function changeRate() {
    rate = rates[(rates.indexOf(rate) + 1) % rates.length];
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearTimeout(silentTimer);
    if (!paused && steps.length) speakCurrent();
    updateControls();
  }
  function setBusy(value, message) {
    const send = document.querySelector('[data-board-action="ask"]');
    if (send) {
      send.disabled = !!value;
      send.textContent = value ? "جاري إعداد الدرس..." : "إرسال السؤال";
    }
    if (message) setNarration(message);
    if (value) {
      const status = document.getElementById("boardStatus");
      if (status) status.textContent = "يقرأ المعلّم خطك ويجهّز الشرح...";
    }
  }
  async function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("تعذرت قراءة الملف."));
      reader.readAsDataURL(file);
    });
  }
  async function imageData(file) {
    if (!file.type.startsWith("image/")) throw new Error("نوع الصورة غير مدعوم.");
    if (file.size > 15 * 1024 * 1024) throw new Error("الصورة أكبر من 15 MB.");
    const src = await readAsDataUrl(file);
    const image = await new Promise((resolve, reject) => {
      const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = src;
    });
    const scale = Math.min(1, 1300 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.68, data = canvas.toDataURL("image/jpeg", quality);
    while (data.length > MAX_IMAGE_CHARS && quality > 0.38) { quality -= 0.08; data = canvas.toDataURL("image/jpeg", quality); }
    if (data.length > MAX_IMAGE_CHARS) throw new Error("تعذّر ضغط الصورة للحجم المسموح.");
    return data;
  }
  async function ensurePdfJs() {
    if (window.pdfjsLib) return;
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("تعذر تحميل قارئ PDF. تحقق من الإنترنت."));
      document.head.appendChild(script);
    });
  }
  async function pdfImages(file) {
    if (file.size > 40 * 1024 * 1024) throw new Error("ملف PDF أكبر من 40 MB.");
    await ensurePdfJs();
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const result = [];
    for (let i = 1; i <= Math.min(3, pdf.numPages); i++) {
      const page = await pdf.getPage(i), base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.1, 1250 / Math.max(base.width, base.height)), view = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
      let data = canvas.toDataURL("image/jpeg", 0.62);
      if (data.length > MAX_IMAGE_CHARS) data = canvas.toDataURL("image/jpeg", 0.4);
      if (data.length > MAX_IMAGE_CHARS) throw new Error("إحدى صفحات PDF أكبر من حجم الإرسال.");
      result.push(data);
    }
    return result;
  }
  async function addFiles(files) {
    for (const file of Array.from(files || [])) {
      if (attachments.length >= MAX_FILES) { setNarration("الحد الأقصى 3 مرفقات لكل سؤال."); break; }
      try {
        const images = file.type === "application/pdf" || /\.pdf$/i.test(file.name) ? await pdfImages(file) : [await imageData(file)];
        for (let i = 0; i < images.length && attachments.length < MAX_FILES; i++) {
          attachments.push({ name: file.name + (images.length > 1 ? " · صفحة " + (i + 1) : ""), data: images[i] });
        }
      } catch (error) { setNarration("تعذّر إرفاق " + file.name + ": " + error.message); }
    }
    renderFiles();
  }
  function mic() {
    const API = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!API) { setNarration("الإملاء الصوتي غير متاح في هذا المتصفح. اكتب سؤالك أو جرّب Chrome."); return; }
    if (recognition) { recognition.stop(); recognition = null; return; }
    recognition = new API();
    recognition.lang = "ar-IQ";
    recognition.interimResults = true;
    recognition.continuous = false;
    let finalText = "";
    const input = document.getElementById("boardQuestion");
    const button = document.querySelector('[data-lesson-action="mic"]');
    if (button) button.textContent = "⏹";
    recognition.onresult = event => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      if (input) input.value = [finalText, interim].filter(Boolean).join(" ");
    };
    recognition.onerror = () => setNarration("تعذّر استخدام الميكروفون. تحقق من الإذن.");
    recognition.onend = () => { recognition = null; if (button) button.textContent = "🎙"; if (input && finalText) input.value = finalText.trim(); };
    recognition.start();
  }
  async function showHistory() {
    const modal = document.getElementById("wb-history-modal");
    if (modal) modal.classList.add("open");
    await renderHistory();
  }
  async function renderHistory() {
    const list = document.getElementById("wb-history-list");
    if (!list) return;
    list.innerHTML = '<div class="wb-history-empty">جاري تحميل الدروس...</div>';
    try {
      const query = (document.getElementById("wb-history-search") || {}).value || "";
      const records = (await allRecords()).filter(r => !query || (r.title + " " + r.prompt + " " + r.summary).toLowerCase().includes(query.toLowerCase()));
      if (!records.length) { list.innerHTML = '<div class="wb-history-empty">ما عندك دروس محفوظة تطابق البحث. ابدأ درساً جديداً وسيُحفظ تلقائياً.</div>'; return; }
      list.innerHTML = records.map(r => {
        const date = new Date(r.updatedAt || Date.now()).toLocaleString("ar-IQ", { dateStyle: "medium", timeStyle: "short" });
        const count = r.boardData && r.boardData.pages ? r.boardData.pages.length : 0;
        return '<article class="wb-history-card"><button class="wb-history-open" data-lesson-action="open-board" data-id="' + esc(r.id) + '"><strong>' + esc(r.title) + '</strong><small>' + esc(date) + ' · ' + count + ' صفحات</small><span>' + esc(r.summary || r.prompt || "سبورة محفوظة") + '</span></button><div><button class="btn btn-outline btn-sm" data-lesson-action="pdf-board" data-id="' + esc(r.id) + '">PDF</button><button class="btn btn-danger btn-sm" data-lesson-action="delete-board" data-id="' + esc(r.id) + '">حذف</button></div></article>';
      }).join("");
    } catch (error) { list.innerHTML = '<div class="wb-history-empty">تعذر تحميل السجل: ' + esc(error.message) + '</div>'; }
  }
  async function openBoard(id) {
    if (openingBoard) return;
    openingBoard = true;
    document.querySelectorAll('[data-lesson-action="new-board"]').forEach(button => { button.disabled = true; });
    const status = document.getElementById("wb-save-state");
    if (status) status.textContent = "جاري استرجاع الدرس...";
    try {
      const record = (await allRecords()).find(r => r.id === id);
      if (!record) throw new Error("لم يتم العثور على الدرس المحفوظ.");
      cancelSpeech();
      const restoreData = JSON.parse(JSON.stringify(record.boardData));
      if (Array.isArray(restoreData.pages) && restoreData.pages.length) restoreData.pageIndex = Math.max(0, restoreData.pages.length - 1);
      await board.importData(restoreData);
      active = { id: record.id, title: record.title || "درس محفوظ", prompt: record.prompt || "", summary: record.summary || "", messages: Array.isArray(record.messages) ? record.messages.slice(-16) : [], steps: Array.isArray(record.steps) ? record.steps.slice(0, 8) : [] };
      try { localStorage.setItem("mushaghibi-active-lesson-id", active.id); } catch (_) {}
      steps = active.steps; stepIndex = steps.length ? 0 : -1; attachments = []; renderFiles(); updateTitle();
      if (steps.length) showStep(0, false);
      else setNarration(active.summary || active.prompt || "تم فتح الدرس المحفوظ. أضف سؤال متابعة.");
      document.getElementById("wb-history-modal")?.classList.remove("open");
      updateControls();
      await saveActive();
      if (status) status.textContent = "تم استرجاع الدرس وحفظه";
    } finally {
      openingBoard = false;
      document.querySelectorAll('[data-lesson-action="new-board"]').forEach(button => { button.disabled = false; });
      updateControls();
    }
  }
  async function newBoard() {
    try { await saveActive(); } catch (_) {}
    cancelSpeech();
    steps = []; stepIndex = -1; paused = false; attachments = [];
    active = { id: newId(), title: "درس جديد", messages: [] };
    try { localStorage.setItem("mushaghibi-active-lesson-id", active.id); } catch (_) {}
    await board.reset();
    updateTitle(); renderFiles();
    setNarration("ابدأ بالرسم أو ارفع مسألة ثم اسأل المعلّم. سيُحفظ الدرس تلقائياً.");
    updateControls();
  }
  async function clearHistory() {
    clearTimeout(saveTimer);
    cancelSpeech();
    const records = await allRecords();
    for (const record of records) await remove(record.id);
    steps = []; stepIndex = -1; paused = false; attachments = [];
    active = { id: newId(), title: "درس جديد", messages: [] };
    try { localStorage.removeItem("mushaghibi-active-lesson-id"); } catch (_) {}
    suppressNextBoardChange = true;
    updateTitle(); renderFiles(); updateControls();
    const status = document.getElementById("wb-save-state");
    if (status) status.textContent = "تم مسح سجل اللوحات";
  }
  async function deleteBoard(id) {
    await remove(id);
    if (id === active.id) await newBoard();
    await renderHistory();
  }
  async function exportBoardPdf(id) {
    const previous = active.id;
    await openBoard(id);
    await board.exportPdf();
    if (previous !== id) await openBoard(previous);
  }
  function asideMarkup() {
    return '<aside class="panel board-side wb-lesson-side">' +
      '<div class="wb-lesson-head"><div class="wb-lesson-brand"><span class="ai-avatar">🧠</span><div><strong>علّمني يا مشاغبي</strong><small id="wb-board-title">درس جديد</small></div></div><div class="wb-lesson-head-actions"><button class="btn btn-outline btn-sm" data-lesson-action="history">لوحاتي</button><button class="btn btn-primary btn-sm" data-lesson-action="new-board">＋ جديد</button></div></div>' +
      '<div class="wb-tutor-controls"><button class="wb-control" data-lesson-action="pause">Ⅱ إيقاف مؤقت</button><button class="wb-control" data-lesson-action="mute">🔊 الصوت يعمل</button><button class="wb-control" id="wb-speed" data-lesson-action="speed">1×</button></div>' +
      '<div class="wb-step-meta"><span id="wb-step-count">بانتظار سؤالك</span><span id="wb-save-state">حفظ تلقائي</span></div><div class="wb-progress-track"><span id="wb-progress-bar"></span></div>' +
      '<div class="wb-narration-wrap"><div class="wb-narration-label">شرح المعلّم</div><div id="boardResponse" class="board-response">ارسم حلك أو أرفق صورة للمسألة، ثم اكتب سؤالك. سيقرأ المعلّم ما أرسلته ويشرح على السبورة خطوة بخطوة.</div><div class="wb-step-buttons"><button class="btn btn-outline btn-sm" data-lesson-action="prev-step" disabled>السابق</button><button class="btn btn-light btn-sm" data-lesson-action="replay" disabled>إعادة الشرح</button><button class="btn btn-light btn-sm" data-lesson-action="follow">اتبع الرسم</button><button class="btn btn-primary btn-sm" data-lesson-action="next-step" disabled>التالي</button></div></div>' +
      '<div class="wb-composer"><div class="wb-composer-title">اسأل عن الحل أو اطلب توضيحاً</div><div class="wb-composer-input"><button class="wb-pen-prompt" data-lesson-action="pen" title="اكتب على السبورة">✎</button><textarea id="boardQuestion" placeholder="مثلاً: حل هذه المسألة خطوة بخطوة، وأين أخطأت؟"></textarea></div><div id="wb-attachments" class="wb-attachments"></div><input id="lessonFiles" type="file" accept="image/*,.pdf,application/pdf" multiple hidden><input type="file" id="boardAttachment" accept="image/*,.pdf,application/pdf" hidden>' +
      '<div class="wb-compose-actions"><div><button class="wb-control" data-lesson-action="attach">＋ صورة / PDF</button><button class="wb-control" data-lesson-action="mic">🎙</button></div><button class="btn btn-primary" data-board-action="ask">إرسال السؤال</button></div><div class="wb-compose-hint">ارسم أثناء الشرح، وأرسل عدة صور أو صفحات PDF مع السؤال.</div></div>' +
      '<div class="wb-privacy-note">الرسم والمرفقات تبقى على جهازك، ولا تُرسل إلى المعلّم إلا عند إرسال السؤال.</div></aside>';
  }
  function modalMarkup() {
    return '<div class="wb-history-modal" id="wb-history-modal"><section class="wb-history-dialog"><header><div><strong>لوحاتي</strong><small>دروسك ورسوماتك المحفوظة تلقائياً</small></div><button class="modal-close" data-lesson-action="close-history">×</button></header><input id="wb-history-search" type="search" placeholder="ابحث في دروسك..."><div id="wb-history-list" class="wb-history-list"></div></section></div>';
  }
  function wireUI() {
    const root = document.querySelector(".whiteboard-layout");
    if (!root || root === wiredRoot) return;
    wiredRoot = root;
    root.addEventListener("click", async event => {
      const el = event.target.closest("[data-lesson-action]");
      if (!el) return;
      const action = el.dataset.lessonAction;
      if (action === "history") showHistory();
      else if (action === "new-board") newBoard();
      else if (action === "attach") root.querySelector("#lessonFiles").click();
      else if (action === "mic") mic();
      else if (action === "pen") {
        drawingMode = !drawingMode;
        board.setDrawingMode(drawingMode);
        el.textContent = drawingMode ? "✎" : "↖";
        el.title = drawingMode ? "إيقاف الكتابة" : "تفعيل الكتابة";
        if (drawingMode) root.querySelector('[data-board-tool="pen"]')?.click();
        const status = document.getElementById("boardStatus");
        if (status) status.textContent = drawingMode ? "وضع الكتابة مفعّل" : "وضع الكتابة متوقف؛ يمكنك تحريك الصفحة.";
      }
      else if (action === "pause") togglePause();
      else if (action === "mute") toggleMute();
      else if (action === "speed") changeRate();
      else if (action === "prev-step") showStep(stepIndex - 1, true);
      else if (action === "replay") showStep(0, true);
      else if (action === "next-step") nextStep();
      else if (action === "follow") document.getElementById("studyBoard")?.scrollIntoView({ behavior: "smooth", block: "center" });
      else if (action === "remove-file") { attachments.splice(Number(el.dataset.index), 1); renderFiles(); }
    });
    root.querySelector("#lessonFiles")?.addEventListener("change", async event => {
      await addFiles(event.target.files);
      event.target.value = "";
    });
    renderFiles(); updateControls(); loadHistoryStatus();
  }
  async function loadHistoryStatus() {
    try {
      const records = await allRecords();
      let activeId = ""; try { activeId = localStorage.getItem("mushaghibi-active-lesson-id") || ""; } catch (_) {}
      const current = records.find(record => record.id === activeId);
      if (current) {
        active = { id: current.id, title: current.title || "درس محفوظ", prompt: current.prompt || "", summary: current.summary || "", messages: Array.isArray(current.messages) ? current.messages.slice(-16) : [], steps: Array.isArray(current.steps) ? current.steps.slice(0, 8) : [] };
        steps = active.steps; stepIndex = steps.length ? 0 : -1;
        updateTitle(); updateControls();
        setNarration(active.summary || active.prompt || "تم استرجاع آخر درس. تابع الحل أو أضف سؤالاً.");
      }
      const node = document.getElementById("wb-save-state");
      if (node) node.textContent = records.length ? records.length + " دروس محفوظة" : "سيُحفظ أول درس تلقائياً";
    } catch (_) {}
  }

  const originalMarkup = board.markup;
  board.markup = function () {
    let html = originalMarkup.call(board);
    html = html.replace(/<aside class="panel board-side">[\s\S]*?<\/aside><\/div>$/, asideMarkup() + "</div>");
    html = html.replace('<span class="tag">✦ علّمني يا مشاغبي</span></div>',
      '<div class="wb-page-head-actions"><button class="btn btn-outline btn-sm" data-lesson-action="history">لوحاتي</button><button class="btn btn-primary btn-sm" data-lesson-action="new-board">＋ درس جديد</button></div></div>');
    return html + modalMarkup();
  };
  const originalInit = board.init;
  board.init = function () { originalInit.call(board); wireUI(); };

  document.addEventListener("click", async event => {
    const el = event.target.closest("[data-lesson-action]");
    if (!el) return;
    const action = el.dataset.lessonAction;
    if ((action === "history" || action === "new-board") && el.closest(".whiteboard-layout")) return;
    if (action === "history") showHistory();
    else if (action === "new-board") await newBoard();
    else if (action === "close-history") document.getElementById("wb-history-modal")?.classList.remove("open");
    else if (action === "open-board") {
      try { await openBoard(el.dataset.id); } catch (error) { setNarration("تعذر فتح الدرس: " + error.message); }
    } else if (action === "delete-board" && confirm("تحذف هذا الدرس المحفوظ نهائياً؟")) {
      try { await deleteBoard(el.dataset.id); } catch (error) { setNarration("تعذر حذف الدرس: " + error.message); }
    } else if (action === "pdf-board") {
      try { await exportBoardPdf(el.dataset.id); } catch (error) { setNarration("تعذر تصدير PDF: " + error.message); }
    }
  });
  document.addEventListener("input", event => {
    if (event.target && event.target.id === "wb-history-search") renderHistory();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") document.getElementById("wb-history-modal")?.classList.remove("open");
  });
  window.addEventListener("mushaghibi:board-changed", () => { if (suppressNextBoardChange) { suppressNextBoardChange = false; return; } if (!savingArchive) queueSave(); });
  window.addEventListener("pagehide", () => { clearTimeout(saveTimer); saveActive().catch(() => {}); });
  window.addEventListener("mushaghibi:board-question", event => {
    const prompt = String(event.detail && event.detail.prompt || "").trim();
    if (prompt) {
      if (!active.prompt) {
        active.prompt = prompt;
        active.title = prompt.length > 72 ? prompt.slice(0, 69) + "..." : prompt;
        updateTitle();
      }
      active.messages.push({ role: "user", text: prompt });
      queueSave();
    }
    setBusy(true, "وصل سؤالك. يقرأ المعلّم خطك ويجهّز شرحاً مرئياً...");
  });

  window.MushaghibiLesson = {
    startLesson,
    setBusy,
    recordAssistant: text => { if (text) active.messages.push({ role: "assistant", text: String(text).slice(0, 5000) }); queueSave(); },
    getMessages: () => active.messages || [],
    getPendingImages: () => attachments.map(item => item.data),
    clearPendingImages: () => { attachments = []; renderFiles(); },
    exportHistory: async () => (await allRecords()).slice(0, MAX_HISTORY),
    clearHistory,
    importHistory: async records => {
      if (!Array.isArray(records)) return;
      for (const r of records.filter(x => x && typeof x.id === "string" && x.boardData && Array.isArray(x.boardData.pages)).slice(0, MAX_HISTORY)) {
        if (JSON.stringify(r).length > MAX_BOARD_BYTES) continue;
        await put({ id: r.id.slice(0, 100), title: String(r.title || "درس مستورد").slice(0, 110), prompt: String(r.prompt || "").slice(0, 700), summary: String(r.summary || "").slice(0, 1800), updatedAt: Number(r.updatedAt) || Date.now(), messages: Array.isArray(r.messages) ? r.messages.slice(-16) : [], boardData: r.boardData });
      }
      await enforceLimits();
    },
    save: saveActive,
    showHistory,
    setNarration,
    getState: () => ({ id: active.id, stepIndex, totalSteps: steps.length, rate, muted, paused, openingBoard, title: active.title })
  };
})();
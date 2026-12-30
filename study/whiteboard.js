(function () {
  "use strict";

  const DB_NAME = "mushaghibi-study";
  const DB_VERSION = 1;
  const STORE = "whiteboards";
  const DOCUMENT_KEY = "main";
  const LEGACY_KEY = "mushaghibi.whiteboard.v1";
  const WIDTH = 1400;
  const HEIGHT = 760;
  const MAX_PAGES = 30;
  const MAX_PDF_PAGES = 20;

  let pages = [];
  let pageIndex = 0;
  let items = [];
  let background = null;
  let backgroundData = null;
  let canvas = null;
  let ctx = null;
  let initializedCanvas = null;
  let activeTool = "pen";
  let drawingEnabled = true;
  let activeColor = "#26343c";
  let activeWidth = 6;
  let currentStroke = null;
  let dbPromise = null;
  let hydrated = false;
  let saveQueue = Promise.resolve();

  const uid = () => "wb-" + Math.random().toString(36).slice(2, 11);
  const blankPage = (title) => ({ id: uid(), title: title || "صفحة جديدة", items: [], backgroundData: null });

  function currentPage() {
    return pages[pageIndex] || null;
  }

  function syncCurrentPage() {
    const page = currentPage();
    if (!page) return;
    page.items = items;
    page.backgroundData = backgroundData;
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("IndexedDB unavailable"));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Database open failed"));
    });
    return dbPromise;
  }

  async function readDocument() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(DOCUMENT_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Database read failed"));
    });
  }

  async function writeDocument(documentData) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(documentData, DOCUMENT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Database write failed"));
      tx.onabort = () => reject(tx.error || new Error("Database write aborted"));
    });
  }

  function readLegacy() {
    try {
      const value = JSON.parse(localStorage.getItem(LEGACY_KEY) || "null");
      if (Array.isArray(value)) return { pages: [{ id: uid(), title: "سبورتي السابقة", items: value, backgroundData: null }], pageIndex: 0 };
      if (value && Array.isArray(value.pages)) return value;
    } catch (_) {}
    return null;
  }

  function sanitizeBoardItem(item) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const clamp = (value, min, max, fallback) => {
      const number = Number(value);
      return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    if (item.kind === "stroke") {
      const points = Array.isArray(item.points) ? item.points.slice(0, 5000).map(point => ({
        x: clamp(point && point.x, 0, WIDTH, 0),
        y: clamp(point && point.y, 0, HEIGHT, 0)
      })) : [];
      if (!points.length) return null;
      const tool = ["pen", "eraser", "highlighter"].includes(item.tool) ? item.tool : "pen";
      const color = /^#[0-9a-f]{3,8}$/i.test(String(item.color || "")) ? item.color : "#26343c";
      return { kind: "stroke", tool, color, width: clamp(item.width, 1, 40, 6), points };
    }
    if (item.kind === "shape" && ["text", "line", "arrow", "rect", "circle"].includes(item.type)) {
      return {
        kind: "shape", type: item.type,
        x: clamp(item.x, 0, 100, 0), y: clamp(item.y, 0, 100, 0),
        x2: clamp(item.x2, 0, 100, 0), y2: clamp(item.y2, 0, 100, 0),
        w: clamp(item.w, 0, 100, 20), h: clamp(item.h, 0, 100, 12), r: clamp(item.r, 0, 100, 5),
        text: String(item.text || "").slice(0, 350),
        color: /^#[0-9a-f]{3,8}$/i.test(String(item.color || "")) ? item.color : "#267d78",
        size: clamp(item.size, 14, 52, 24), width: clamp(item.width, 2, 12, 3), aiGenerated: !!item.aiGenerated
      };
    }
    return null;
  }

  function safeBackground(value) {
    return typeof value === "string" && value.length <= 1800000 && /^data:image\/(jpeg|png|webp);base64,/i.test(value) ? value : null;
  }

  async function hydrate() {
    if (hydrated) return;
    try {
      let documentData = await readDocument();
      if (!documentData) {
        documentData = readLegacy();
        if (documentData) await writeDocument(documentData);
      }
      if (documentData && Array.isArray(documentData.pages) && documentData.pages.length) {
        pages = documentData.pages.filter(p => p && typeof p === "object" && !Array.isArray(p)).slice(0, MAX_PAGES).map((p, i) => ({
          id: String(p.id || uid()),
          title: String(p.title || ("صفحة " + (i + 1))).slice(0, 80),
          items: Array.isArray(p.items) ? p.items.slice(-1200).map(sanitizeBoardItem).filter(Boolean) : [],
          backgroundData: safeBackground(p.backgroundData)
        }));
        pageIndex = Math.max(0, Math.min(pages.length - 1, Number(documentData.pageIndex) || 0));
      }
    } catch (error) {
      setResponse("تعذر فتح التخزين المحلي المتقدم. سيحاول التطبيق استخدام التخزين الاحتياطي: " + error.message);
      const old = readLegacy();
      if (old && Array.isArray(old.pages)) pages = old.pages.filter(p => p && typeof p === "object" && !Array.isArray(p)).slice(0, MAX_PAGES).map((p, i) => ({
        id: String(p.id || uid()), title: String(p.title || ("صفحة " + (i + 1))).slice(0, 80),
        items: Array.isArray(p.items) ? p.items.slice(-1200).map(sanitizeBoardItem).filter(Boolean) : [],
        backgroundData: safeBackground(p.backgroundData)
      }));
    }
    if (!pages.length) pages = [blankPage("الصفحة الأولى")];
    await activatePage(pageIndex, false);
    hydrated = true;
    updatePageControls();
    setStatus("تم تحميل السبورة · " + pages.length + " صفحة");
  }

  function persist() {
    syncCurrentPage();
    const stablePages = pages.map(page => ({ id: page.id, title: page.title, backgroundData: page.backgroundData, items: (page.items || []).map(item => item.kind === "stroke" ? ({ ...item, points: (item.points || []).map(point => ({ x: point.x, y: point.y })) }) : ({ ...item })) }));
    const documentData = { version: 2, pages: stablePages, pageIndex: pageIndex, updatedAt: Date.now() };
    saveQueue = saveQueue.then(async () => {
      try {
        await writeDocument(documentData);
        setStatus("تم الحفظ تلقائياً · " + pages.length + " صفحة");
        window.dispatchEvent(new CustomEvent("mushaghibi:board-changed", { detail: { updatedAt: documentData.updatedAt } }));
      } catch (error) {
        try {
          localStorage.setItem(LEGACY_KEY, JSON.stringify(documentData));
          setStatus("حُفظت نسخة احتياطية محلية. مساحة IndexedDB غير متاحة.");
        } catch (_) {
          setStatus("تعذر حفظ السبورة. صدّر صفحاتك كـ PDF لتفادي فقدانها.");
          setResponse("تعذر حفظ التعديلات بسبب امتلاء مساحة التخزين. صدّر السبورة واحذف بعض الصور أو الصفحات.");
        }
      }
    }).catch(() => {});
    return saveQueue;
  }

  function markup() {
    return '<div class="page-head"><div><div class="eyebrow">ارسم، جرّب، وافهم</div><h1 class="page-title">السبورة الذكية</h1><p class="page-desc">دفتر مرئي متعدد الصفحات. اكتب المسألة بيدك، أرفق صفحات من ملزمتك، ودع المعلّم يراجع خطواتك.</p></div><span class="tag">✦ علّمني يا مشاغبي</span></div>' +
      '<div class="whiteboard-layout"><section class="panel whiteboard-main"><div class="board-pagebar">' +
      '<div class="board-page-controls"><button class="board-action" data-board-action="prevPage" title="الصفحة السابقة">‹</button><span id="boardPageLabel">صفحة 1 من 1</span><button class="board-action" data-board-action="nextPage" title="الصفحة التالية">›</button></div>' +
      '<div class="board-page-actions"><button class="btn btn-outline btn-sm" data-board-action="newPage">＋ صفحة</button><button class="btn btn-outline btn-sm" data-board-action="duplicatePage">نسخ</button><button class="btn btn-danger btn-sm" data-board-action="deletePage">حذف الصفحة</button></div></div>' +
      '<div class="board-toolbar"><div class="board-tool-group"><button class="board-tool active" data-board-tool="pen" title="قلم">✎ <span>قلم</span></button><button class="board-tool" data-board-tool="highlighter" title="مظلّل">▰ <span>تمييز</span></button><button class="board-tool" data-board-tool="eraser" title="ممحاة">⌫ <span>ممحاة</span></button><button class="board-tool" data-board-tool="text" title="كتابة نص">T <span>نص</span></button></div>' +
      '<div class="board-tool-group board-colors"><button class="board-color active" data-board-color="#26343c" style="--swatch:#26343c" title="أسود"></button><button class="board-color" data-board-color="#2878c7" style="--swatch:#2878c7" title="أزرق"></button><button class="board-color" data-board-color="#d84f4f" style="--swatch:#d84f4f" title="أحمر"></button><button class="board-color" data-board-color="#ed8a32" style="--swatch:#ed8a32" title="برتقالي"></button><button class="board-color" data-board-color="#d85caa" style="--swatch:#d85caa" title="وردي"></button><button class="board-color" data-board-color="#31956d" style="--swatch:#31956d" title="أخضر"></button></div>' +
      '<div class="board-tool-group board-widths"><button class="board-width" data-board-width="3" title="رفيع"><i style="height:3px;width:20px"></i></button><button class="board-width active" data-board-width="6" title="متوسط"><i style="height:6px;width:20px"></i></button><button class="board-width" data-board-width="11" title="عريض"><i style="height:11px;width:20px"></i></button></div>' +
      '<div class="board-tool-group board-actions"><button class="board-action" data-board-action="undo" title="تراجع">↶</button><button class="board-action" data-board-action="clear" title="مسح الصفحة">⌫</button></div></div>' +
      '<div class="board-canvas-wrap"><canvas id="studyBoard" width="1400" height="760" aria-label="سبورة للرسم والكتابة"></canvas></div>' +
      '<div class="board-underbar"><span id="boardStatus">استخدم إصبعك أو القلم الإلكتروني للكتابة</span><div><button class="btn btn-outline btn-sm" data-board-action="exportPng">↓ صورة الصفحة</button> <button class="btn btn-primary btn-sm" data-board-action="exportPdf">↓ دفتر PDF</button></div></div></section>' +
      '<aside class="panel board-side"><div class="panel-head"><h3>اسأل المعلّم</h3><span class="ai-avatar">🧠</span></div><p class="page-desc" style="margin:0 0 12px">ارسم خطواتك أو استورد صورة / PDF، ثم اطلب مراجعة الحل. المعلّم يستطيع اقتراح شرح مرئي على نفس الصفحة.</p>' +
      '<div class="field"><label for="boardQuestion">سؤالك</label><textarea id="boardQuestion" placeholder="مثلاً: أين أخطأت في الحل؟ وضّح لي القانون والخطوة التالية..."></textarea></div><input type="file" id="boardAttachment" accept="image/*,.pdf,application/pdf" hidden>' +
      '<div class="board-side-actions"><button class="btn btn-outline btn-sm" data-board-action="attach">＋ أرفق صورة</button><button class="btn btn-outline btn-sm" data-board-action="attachPdf">＋ أرفق PDF</button></div><button class="btn btn-primary" style="width:100%;margin-top:8px" data-board-action="ask">✦ أرسل للمعلّم</button>' +
      '<div id="boardResponse" class="board-response">سيظهر شرح المعلّم هنا بعد إرسال سؤالك. الرسم وحفظ الصفحات يعملان محلياً، وتحليل الصورة يحتاج ربط نموذج يدعم الرؤية.</div>' +
      '<div class="connection-note">لتحليل الكتابة وإضافة رسومات ذكية، اربط خادم AI من الإعدادات واختر نموذجاً يدعم الصور. لا تُرسل السبورة إلا عند ضغطك على زر الإرسال.</div><hr class="divider"><h4 class="board-subtitle">اختصارات</h4><ul class="board-tips"><li>القلم والممحاة يعملان باللمس والماوس.</li><li>اضغط T ثم المس مكان الكتابة لإضافة نص.</li><li>يمكنك استيراد حتى 20 صفحة من ملف PDF واحد.</li><li>كل صفحة تحفظ خلفيتها ورسوماتها تلقائياً.</li></ul></aside></div>';
  }

  function setResponse(message) {
    const node = document.getElementById("boardResponse");
    if (node) node.textContent = String(message || "");
  }
  function setStatus(message) {
    const node = document.getElementById("boardStatus");
    if (node) node.textContent = String(message || "");
  }
  function updatePageControls() {
    const label = document.getElementById("boardPageLabel");
    if (label) label.textContent = "صفحة " + (pageIndex + 1) + " من " + pages.length + " · " + (currentPage() ? currentPage().title : "");
    const prev = document.querySelector('[data-board-action="prevPage"]');
    const next = document.querySelector('[data-board-action="nextPage"]');
    if (prev) prev.disabled = pageIndex <= 0;
    if (next) next.disabled = pageIndex >= pages.length - 1;
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      if (!dataUrl) return resolve(null);
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("تعذر قراءة صورة الخلفية."));
      image.src = dataUrl;
    });
  }

  async function activatePage(index, saveBefore) {
    if (saveBefore !== false) {
      syncCurrentPage();
      await persist();
    }
    pageIndex = Math.max(0, Math.min(pages.length - 1, index));
    const page = currentPage();
    items = page.items || [];
    backgroundData = page.backgroundData || null;
    background = null;
    if (backgroundData) {
      try { background = await loadImage(backgroundData); }
      catch (error) { backgroundData = null; page.backgroundData = null; setResponse(error.message); }
    }
    redraw();
    updatePageControls();
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(WIDTH, (event.clientX - rect.left) / rect.width * WIDTH)),
      y: Math.max(0, Math.min(HEIGHT, (event.clientY - rect.top) / rect.height * HEIGHT))
    };
  }

  function drawBoardItem(target, item) {
    if (!target || !item) return;
    target.save();
    if (item.kind === "stroke") {
      const pts = item.points || [];
      if (!pts.length) { target.restore(); return; }
      target.lineCap = "round";
      target.lineJoin = "round";
      target.lineWidth = item.tool === "highlighter" ? Math.max(15, (item.width || 5) * 3) : (item.width || 5);
      if (item.tool === "eraser") {
        target.globalCompositeOperation = "destination-out";
        target.strokeStyle = "rgba(0,0,0,1)";
      } else {
        target.globalCompositeOperation = "source-over";
        target.strokeStyle = item.color || "#26343c";
        target.globalAlpha = item.tool === "highlighter" ? .23 : 1;
      }
      target.beginPath();
      target.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 1) target.lineTo(pts[0].x + .1, pts[0].y + .1);
      else for (let i = 1; i < pts.length; i++) target.lineTo(pts[i].x, pts[i].y);
      target.stroke();
    } else if (item.kind === "shape") {
      const unit = value => Math.max(0, Math.min(1, Number(value) / 100));
      const x = unit(item.x || 0) * WIDTH, y = unit(item.y || 0) * HEIGHT;
      const color = /^#[0-9a-f]{3,8}$/i.test(String(item.color || "")) ? item.color : "#267d78";
      target.strokeStyle = color; target.fillStyle = color; target.lineWidth = Math.max(2, Math.min(15, Number(item.width) || 3));
      if (item.type === "text") {
        const size = Math.max(14, Math.min(52, Number(item.size) || 25));
        target.font = "600 " + size + "px 'IBM Plex Sans Arabic', sans-serif";
        target.textAlign = "right"; target.textBaseline = "top"; target.direction = "rtl";
        String(item.text || "").split("\n").slice(0, 8).forEach((line, i) => target.fillText(line.slice(0, 90), x, y + i * (size + 9)));
      } else if (item.type === "rect") {
        target.strokeRect(x, y, unit(item.w || 20) * WIDTH, unit(item.h || 12) * HEIGHT);
      } else if (item.type === "circle") {
        target.beginPath(); target.arc(x, y, unit(item.r || 5) * Math.min(WIDTH, HEIGHT), 0, Math.PI * 2); target.stroke();
      } else if (item.type === "line" || item.type === "arrow") {
        const x2 = unit(item.x2 || 0) * WIDTH, y2 = unit(item.y2 || 0) * HEIGHT;
        target.beginPath(); target.moveTo(x, y); target.lineTo(x2, y2); target.stroke();
        if (item.type === "arrow") {
          const angle = Math.atan2(y2 - y, x2 - x), head = 17;
          target.beginPath(); target.moveTo(x2, y2);
          target.lineTo(x2 - head * Math.cos(angle - .45), y2 - head * Math.sin(angle - .45));
          target.moveTo(x2, y2);
          target.lineTo(x2 - head * Math.cos(angle + .45), y2 - head * Math.sin(angle + .45));
          target.stroke();
        }
      }
    }
    target.restore();
  }

  function drawBackground(target, image) {
    target.save();
    target.globalCompositeOperation = "source-over";
    target.fillStyle = "#fff";
    target.fillRect(0, 0, WIDTH, HEIGHT);
    if (image) {
      const scale = Math.min(WIDTH / image.width, HEIGHT / image.height);
      const width = image.width * scale, height = image.height * scale;
      target.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
    } else {
      target.strokeStyle = "#f0f3f1"; target.lineWidth = 1;
      for (let x = 0; x <= WIDTH; x += 50) { target.beginPath(); target.moveTo(x, 0); target.lineTo(x, HEIGHT); target.stroke(); }
      for (let y = 0; y <= HEIGHT; y += 50) { target.beginPath(); target.moveTo(0, y); target.lineTo(WIDTH, y); target.stroke(); }
    }
    target.restore();
  }

  function redraw() {
    if (!ctx || !canvas) return;
    drawBackground(ctx, background);
    items.forEach(item => drawBoardItem(ctx, item));
  }

  function setTool(name) {
    activeTool = name;
    document.querySelectorAll("[data-board-tool]").forEach(button => button.classList.toggle("active", button.dataset.boardTool === name));
    setStatus(name === "eraser" ? "الممحاة: مرّر فوق ما تريد إزالته" : name === "highlighter" ? "المظلّل: حدّد الفكرة المهمة" : name === "text" ? "المس موضعاً على السبورة لإضافة نص" : "القلم جاهز للكتابة");
  }

  function onPointerDown(event) {
    if (!drawingEnabled) return;
    if (!hydrated) { setStatus("جاري تحميل دفتر السبورة..."); return; }
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    const p = point(event);
    if (activeTool === "text") {
      const value = window.prompt("اكتب النص الذي تريد إضافته:");
      if (value && value.trim()) {
        items.push({ kind: "shape", type: "text", x: p.x / WIDTH * 100, y: p.y / HEIGHT * 100, text: value.trim().slice(0, 350), color: activeColor, size: Math.max(18, activeWidth * 5) });
        persist(); redraw();
      }
      return;
    }
    try { canvas.setPointerCapture(event.pointerId); } catch (_) {}
    currentStroke = { kind: "stroke", tool: activeTool, color: activeColor, width: activeWidth, points: [p] };
    items.push(currentStroke);
    redraw();
  }

  function onPointerMove(event) {
    if (!currentStroke) return;
    event.preventDefault();
    currentStroke.points.push(point(event));
    redraw();
  }

  function onPointerUp(event) {
    if (!currentStroke) return;
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch (_) {}
    currentStroke = null;
    persist();
    setStatus("تم حفظ الرسم تلقائياً");
  }

  function setPageName() {
    const page = currentPage();
    if (!page) return;
    const title = window.prompt("اسم الصفحة:", page.title || "صفحة جديدة");
    if (title && title.trim()) { page.title = title.trim().slice(0, 80); persist(); updatePageControls(); }
  }

  async function newPage(copy) {
    if (pages.length >= MAX_PAGES) { setResponse("وصلت إلى الحد الأقصى: " + MAX_PAGES + " صفحة في دفتر واحد."); return; }
    syncCurrentPage();
    let page = blankPage("صفحة " + (pages.length + 1));
    if (copy) {
      const old = currentPage();
      page.title = (old.title || "صفحة") + " — نسخة";
      page.items = JSON.parse(JSON.stringify(items));
      page.backgroundData = backgroundData;
    }
    pages.splice(pageIndex + 1, 0, page);
    await activatePage(pageIndex + 1, false);
    persist();
    setStatus("تمت إضافة صفحة جديدة");
  }

  async function deletePage() {
    if (pages.length === 1) {
      if (!confirm("هذه آخر صفحة. هل تريد مسح محتواها بدلاً من حذف الدفتر؟")) return;
      items = []; background = null; backgroundData = null;
      currentPage().items = []; currentPage().backgroundData = null;
      persist(); redraw(); setResponse("تم تفريغ الصفحة."); return;
    }
    if (!confirm("حذف هذه الصفحة ومحتواها نهائياً؟")) return;
    pages.splice(pageIndex, 1);
    pageIndex = Math.min(pageIndex, pages.length - 1);
    await activatePage(pageIndex, false);
    persist();
  }

  function undo() {
    if (!items.length) return;
    items.pop(); persist(); redraw(); setStatus("تم التراجع عن آخر خطوة");
  }

  function clearPage() {
    if (!confirm("تمسح كل ما على هذه الصفحة، بما في ذلك الخلفية؟")) return;
    items = []; background = null; backgroundData = null;
    syncCurrentPage(); persist(); redraw();
    setResponse("الصفحة جاهزة لعمل جديد."); setStatus("تم مسح الصفحة");
  }

  async function normalizeImage(file) {
    if (!file || !file.type || !file.type.startsWith("image/")) throw new Error("اختر ملف صورة صالحاً.");
    if (file.size > 15 * 1024 * 1024) throw new Error("حجم الصورة أكبر من 15 MB.");
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("تعذر قراءة الملف."));
      reader.readAsDataURL(file);
    });
    const image = await loadImage(dataUrl);
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(image.width * scale));
    out.height = Math.max(1, Math.round(image.height * scale));
    out.getContext("2d").drawImage(image, 0, 0, out.width, out.height);
    return out.toDataURL("image/jpeg", .83);
  }

  async function addImageBackground(file) {
    if (!file || !file.type.startsWith("image/")) { setResponse("اختر صورة بصيغة مدعومة."); return; }
    const data = await normalizeImage(file);
    background = await loadImage(data);
    backgroundData = data;
    syncCurrentPage(); await persist(); redraw();
    setStatus("أُضيفت الصورة وحُفظت كخلفية لهذه الصفحة");
  }

  async function importPdf(file) {
    if (!file || !(file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) { setResponse("اختر ملف PDF."); return; }
    if (file.size > 40 * 1024 * 1024) throw new Error("حجم ملف PDF أكبر من 40 MB.");
    if (pages.length >= MAX_PAGES) throw new Error("وصلت إلى الحد الأقصى لصفحات الدفتر.");
    if (!window.pdfjsLib) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
        script.onload = resolve; script.onerror = () => reject(new Error("تعذر تحميل مكتبة PDF.js."));
        document.head.appendChild(script);
      });
    }
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const doc = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const count = Math.min(doc.numPages, MAX_PDF_PAGES, MAX_PAGES - pages.length);
    if (count < 1) throw new Error("لا توجد مساحة لإضافة صفحات أخرى.");
    const added = [];
    for (let index = 1; index <= count; index++) {
      setStatus("استيراد صفحات PDF: " + index + " / " + count);
      const page = await doc.getPage(index);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.45, 2000 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const tmp = document.createElement("canvas");
      tmp.width = Math.ceil(viewport.width); tmp.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: tmp.getContext("2d"), viewport }).promise;
      const data = tmp.toDataURL("image/jpeg", .82);
      added.push({ id: uid(), title: file.name + " · " + index, items: [], backgroundData: data });
    }
    const insertAt = pageIndex + 1;
    pages.splice.apply(pages, [insertAt, 0].concat(added));
    await activatePage(insertAt, true);
    await persist();
    setResponse("استوردت " + added.length + " صفحة من الملف. يمكنك الكتابة فوق كل صفحة.");
    setStatus("اكتمل استيراد PDF");
    if (doc.numPages > count) setResponse("استوردت أول " + count + " صفحة من أصل " + doc.numPages + " لتجنّب استهلاك ذاكرة الجهاز.");
  }

  async function chooseAttachment(file) {
    if (!file) return;
    try {
      if (file.type.startsWith("image/")) await addImageBackground(file);
      else if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) await importPdf(file);
      else setResponse("نوع الملف غير مدعوم. اختر صورة أو PDF.");
    } catch (error) { setResponse("تعذر استيراد المرفق: " + error.message); }
  }

  function snapshot() {
    if (!canvas) throw new Error("السبورة غير جاهزة بعد.");
    const out = document.createElement("canvas");
    let scale = Math.min(1, 1050 / WIDTH);
    let data = "";
    do {
      out.width = Math.round(WIDTH * scale);
      out.height = Math.round(HEIGHT * scale);
      out.getContext("2d").drawImage(canvas, 0, 0, out.width, out.height);
      data = out.toDataURL("image/jpeg", .56);
      if (data.length <= 320000) break;
      scale *= .78;
    } while (scale > .35);
    return data;
  }

  function ask() {
    const question = (document.getElementById("boardQuestion") || {}).value || "";
    const pendingImages = window.MushaghibiLesson && window.MushaghibiLesson.getPendingImages ? window.MushaghibiLesson.getPendingImages() : [];
    if (!items.length && !background && !question.trim() && !pendingImages.length) { setResponse("ارسم مسألة أو اكتب سؤالك أو أرفق صورة أولاً."); return; }
    setResponse("أرسلنا لقطة الصفحة الحالية إلى المعلّم. انتظر تحليلها...");
    setStatus("جاري تحليل الصفحة الحالية...");
    window.dispatchEvent(new CustomEvent("mushaghibi:board-question", {
      detail: { prompt: question.trim() || "اقرأ ما على السبورة أو المرفقات، تحقق من خطوات الحل، ثم اشرح الحل خطوة بخطوة على اللوحة.", imageData: snapshot(), images: pendingImages, pageTitle: currentPage() ? currentPage().title : "" }
    }));
  }

  async function pageImageData(page) {
    const out = document.createElement("canvas");
    out.width = WIDTH; out.height = HEIGHT;
    const target = out.getContext("2d");
    let image = null;
    if (page.backgroundData) {
      try { image = await loadImage(page.backgroundData); } catch (_) {}
    }
    drawBackground(target, image);
    (page.items || []).forEach(item => drawBoardItem(target, item));
    return out.toDataURL("image/jpeg", .9);
  }

  async function exportPdf() {
    try {
      const script = document.createElement("script");
      if (!window.jspdf) {
        await new Promise((resolve, reject) => {
          script.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
          script.onload = resolve; script.onerror = () => reject(new Error("تعذر تحميل مكتبة PDF."));
          document.head.appendChild(script);
        });
      }
      const PDF = window.jspdf && window.jspdf.jsPDF;
      if (!PDF) throw new Error("مكتبة PDF غير متاحة");
      syncCurrentPage(); await persist();
      const pdf = new PDF({ orientation: "landscape", unit: "mm", format: "a4" });
      for (let i = 0; i < pages.length; i++) {
        setStatus("تجهيز PDF: " + (i + 1) + " / " + pages.length);
        if (i > 0) pdf.addPage("a4", "landscape");
        pdf.addImage(await pageImageData(pages[i]), "JPEG", 0, 0, 297, 210);
      }
      pdf.save("mushaghibi-study-board.pdf");
      setStatus("تم تصدير " + pages.length + " صفحة إلى PDF");
    } catch (error) { setResponse("تعذر حفظ PDF: " + error.message); }
  }

  function exportPng() {
    const link = document.createElement("a");
    link.download = "mushaghibi-whiteboard-page-" + (pageIndex + 1) + ".png";
    link.href = canvas.toDataURL("image/png");
    link.click();
    setStatus("تم تنزيل صورة الصفحة الحالية");
  }

  function bind() {
    canvas = document.getElementById("studyBoard");
    if (!canvas || canvas === initializedCanvas) return;
    initializedCanvas = canvas;
    ctx = canvas.getContext("2d");
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    const root = canvas.closest(".whiteboard-layout");
    root.addEventListener("click", async (event) => {
      const toolButton = event.target.closest("[data-board-tool]");
      if (toolButton) { setTool(toolButton.dataset.boardTool); return; }
      const colorButton = event.target.closest("[data-board-color]");
      if (colorButton) {
        activeColor = colorButton.dataset.boardColor;
        root.querySelectorAll("[data-board-color]").forEach(b => b.classList.toggle("active", b === colorButton));
        return;
      }
      const widthButton = event.target.closest("[data-board-width]");
      if (widthButton) {
        activeWidth = Number(widthButton.dataset.boardWidth);
        root.querySelectorAll("[data-board-width]").forEach(b => b.classList.toggle("active", b === widthButton));
        return;
      }
      const actionButton = event.target.closest("[data-board-action]");
      if (!actionButton) return;
      const action = actionButton.dataset.boardAction;
      if (!hydrated) { setStatus("جاري تحميل دفتر السبورة..."); return; }
      if (action === "undo") undo();
      else if (action === "clear") clearPage();
      else if (action === "prevPage") await activatePage(pageIndex - 1, true);
      else if (action === "nextPage") await activatePage(pageIndex + 1, true);
      else if (action === "newPage") await newPage(false);
      else if (action === "duplicatePage") await newPage(true);
      else if (action === "deletePage") await deletePage();
      else if (action === "renamePage") setPageName();
      else if (action === "attach") root.querySelector("#boardAttachment").click();
      else if (action === "attachPdf") { const input = root.querySelector("#boardAttachment"); input.accept = ".pdf,application/pdf"; input.click(); }
      else if (action === "ask") ask();
      else if (action === "exportPng") exportPng();
      else if (action === "exportPdf") exportPdf();
    });
    root.querySelector("#boardAttachment").addEventListener("change", async event => {
      await chooseAttachment(event.target.files[0]);
      event.target.value = "";
    });
    const label = root.querySelector("#boardPageLabel");
    if (label) {
      label.title = "اضغط لتغيير اسم الصفحة";
      label.style.cursor = "pointer";
      label.addEventListener("click", setPageName);
    }
    if (!hydrated) hydrate().catch(error => setResponse("تعذر تحميل السبورة: " + error.message));
    else activatePage(pageIndex, false);
  }

  function setDrawingMode(enabled) {
    drawingEnabled = !!enabled;
    if (canvas) {
      canvas.style.cursor = drawingEnabled ? "crosshair" : "grab";
      canvas.style.touchAction = drawingEnabled ? "none" : "pan-y";
    }
    return drawingEnabled;
  }

  function drawAI(shapes) {
    const allowed = ["text", "line", "arrow", "rect", "circle"];
    (Array.isArray(shapes) ? shapes.slice(0, 35) : []).forEach(shape => {
      if (!shape || !allowed.includes(shape.type)) return;
      const color = /^#[0-9a-f]{3,8}$/i.test(String(shape.color || "")) ? shape.color : "#267d78";
      items.push({
        kind: "shape", type: shape.type,
        x: Number(shape.x) || 0, y: Number(shape.y) || 0,
        x2: Number(shape.x2) || 0, y2: Number(shape.y2) || 0,
        w: Number(shape.w) || 20, h: Number(shape.h) || 12,
        r: Number(shape.r) || 5,
        text: String(shape.text || "").slice(0, 350),
        color: color,
        size: Math.max(14, Math.min(52, Number(shape.size) || 24)),
        width: Math.max(2, Math.min(12, Number(shape.width) || 3)),
        aiGenerated: true
      });
    });
    persist(); redraw();
  }

  function clearAI() {
    items = items.filter(item => !item.aiGenerated);
    syncCurrentPage();
    persist();
    redraw();
  }

  async function exportDocument() {
    syncCurrentPage();
    await persist();
    return JSON.parse(JSON.stringify({ version: 2, pages: pages, pageIndex: pageIndex, updatedAt: Date.now() }));
  }

  async function importDocument(documentData) {
    if (!documentData || !Array.isArray(documentData.pages) || !documentData.pages.length) throw new Error("نسخة السبورة الاحتياطية غير صالحة.");
    if (JSON.stringify(documentData).length > 12000000) throw new Error("حجم دفتر السبورة أكبر من الحد المسموح للاستيراد.");
    const validPages = documentData.pages.filter(page => page && typeof page === "object" && !Array.isArray(page)).slice(0, MAX_PAGES);
    if (!validPages.length) throw new Error("لا توجد صفحات صالحة في النسخة الاحتياطية.");
    pages = validPages.map((page, index) => ({
      id: String(page.id || uid()),
      title: String(page.title || ("صفحة " + (index + 1))).slice(0, 80),
      backgroundData: safeBackground(page.backgroundData),
      items: Array.isArray(page.items) ? page.items.slice(0, 1200).map(sanitizeBoardItem).filter(Boolean) : []
    }));
    pageIndex = Math.max(0, Math.min(pages.length - 1, Number(documentData.pageIndex) || 0));
    await activatePage(pageIndex, false);
    await persist();
    localStorage.removeItem(LEGACY_KEY);
    setStatus("تم استيراد دفتر السبورة · " + pages.length + " صفحة");
  }

  async function resetDocument() {
    pages = [blankPage("الصفحة الأولى")];
    pageIndex = 0;
    items = [];
    background = null;
    backgroundData = null;
    localStorage.removeItem(LEGACY_KEY);
    await persist();
    redraw();
    updatePageControls();
    setResponse("تمت إعادة ضبط دفتر السبورة.");
    setStatus("السبورة فارغة وجاهزة");
  }

  window.MushaghibiBoard = {
    markup: markup,
    init: bind,
    drawAI: drawAI,
    setDrawingMode: setDrawingMode,
    clearAI: clearAI,
    exportPdf: exportPdf,
    setResponse: setResponse,
    setStatus: setStatus,
    snapshot: snapshot,
    exportData: exportDocument,
    importData: importDocument,
    reset: resetDocument
  };
})();
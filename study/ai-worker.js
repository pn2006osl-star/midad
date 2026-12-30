const corsFor = (origin, env) => {
  // Fail closed: explicitly configure the exact website origin in Worker settings.
  const allowed = String(env.ALLOWED_ORIGIN || "").replace(/\/$/, "");
  const ok = Boolean(allowed) && origin === allowed;
  return {
    "Access-Control-Allow-Origin": ok ? allowed : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
};

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors }
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const modeInstructions = {
  explain: "اشرح المادة بتسلسل تدريجي: الفكرة الأساسية، المصطلحات، العلاقات، القوانين، ثم مراجعة قصيرة. لا تختلق معلومات غير موجودة في المصدر. إذا كانت هناك خطوة ناقصة فقل ذلك.",
  flashcards: "حوّل النص إلى بطاقات سؤال وجواب مفيدة للاسترجاع النشط. أخرج JSON صالحاً فقط بالشكل {\"cards\":[{\"front\":\"...\",\"back\":\"...\"}]}. اجعل الإجابات دقيقة ومختصرة، ولا تستخدم إلا النص المصدر.",
  quiz: "أنشئ أسئلة اختيار من متعدد من المادة حصراً. أخرج JSON صالحاً فقط بالشكل {\"questions\":[{\"question\":\"...\",\"options\":[\"...\",\"...\",\"...\",\"...\"],\"answer\":0,\"answerText\":\"...\",\"explanation\":\"...\"}]}. answer هو رقم الخيار الصحيح بدءاً من الصفر. لا تجعل أكثر من خيار صحيحاً ولا تضف معلومات خارج النص.",
  chat: "أجب كمدرّس صبور ودقيق. اشرح السبب والخطوات لا النتيجة فقط. استخدم العربية الواضحة ويمكنك استعمال اللهجة العراقية الخفيفة عند ملاءمتها. إذا كان السؤال عن مادة مرفوعة فالتزم بالمصدر وميّز أي معلومة خارجية بوضوح.",
  health: "هذا اختبار اتصال تقني قصير. أجب بكلمة جاهز فقط، ولا تضف أي شرح آخر.",
  whiteboard: `أنت مدرس يشرح على سبورة تفاعلية، لا تكتفِ بإجابة نهائية. اقرأ كتابة الطالب والصور والمرفقات بعناية، ثم راجع الحل وصحح الأخطاء بوضوح. أعد JSON صالحاً فقط بلا Markdown بهذا الشكل:
{"speech":"ملخص قصير للدرس","steps":[{"speech":"الخطوة الأولى كما ستُقال للطالب بصوت عالٍ","elements":[{"type":"text","x":8,"y":8,"text":"عنوان أو خطوة قصيرة","color":"#267d78","size":27},{"type":"arrow","x":20,"y":30,"x2":40,"y2":45,"color":"#d84f4f"}]}]}
أنشئ من 3 إلى 6 خطوات متسلسلة عند وجود مادة كافية. كل خطوة تحتوي على شرح صوتي واضح وموجز وعناصر مرئية قليلة تظهر معها. استخدم أنواع العناصر text وline وarrow وrect وcircle فقط. جميع الإحداثيات نسب مئوية من 0 إلى 100 وليست بكسلات. النصوص العربية قصيرة ومقروءة. أشر إلى الخطأ في موضعه ثم اشرح التصحيح، ولا ترسم الحل النهائي دفعة واحدة. إذا كانت الكتابة غير مقروءة أو البيانات غير كافية، صرّح بذلك ولا تخمّن. لا تضف معلومات خارج المرفقات إلا كتوضيح معلن.` 
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsFor(origin, env);

    if (request.method === "OPTIONS") {
      if (cors["Access-Control-Allow-Origin"] === "null") return new Response("Origin not allowed", { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, cors);
    if (cors["Access-Control-Allow-Origin"] === "null") return json({ error: "Origin not allowed" }, 403, cors);

    const cloudflareAI = Boolean(env.AI && typeof env.AI.run === "function");
    if (!cloudflareAI && !env.APP_ACCESS_TOKEN) return json({ error: "Worker setup is incomplete: APP_ACCESS_TOKEN is missing." }, 503, cors);
    if (env.APP_ACCESS_TOKEN) {
      const authorization = request.headers.get("Authorization") || "";
      const token = authorization.replace(/^Bearer\s+/i, "");
      if (!safeEqual(token, env.APP_ACCESS_TOKEN)) return json({ error: "رمز الوصول غير صحيح." }, 401, cors);
    }

    if (!cloudflareAI && (!env.AI_API_KEY || !env.AI_MODEL)) {
      return json({ error: "Worker setup is incomplete: add AI_API_KEY and AI_MODEL as secrets/variables." }, 503, cors);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > 800000) return json({ error: "حجم الطلب أكبر من الحد المسموح." }, 413, cors);

    let payload;
    try {
      const raw = await request.text();
      if (raw.length > 800000) return json({ error: "حجم الطلب أكبر من الحد المسموح." }, 413, cors);
      payload = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON request." }, 400, cors);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return json({ error: "يجب أن يكون الطلب كائناً بصيغة JSON." }, 400, cors);
    }

    const message = String(payload.message || "").slice(0, 12000);
    const context = String(payload.context || "").slice(0, 50000);
    const mode = String(payload.mode || "chat");
    const imageInputs = Array.isArray(payload.images) ? payload.images.slice(0, 4) : (typeof payload.imageData === "string" ? [payload.imageData] : []);
    const imageTotal = imageInputs.reduce((sum, image) => sum + (typeof image === "string" ? image.length : 999999), 0);
    if (imageInputs.some(image => typeof image !== "string" || !/^data:image\/(jpeg|png|webp);base64,/i.test(image) || image.length > 400000) || imageTotal > 650000) {
      return json({ error: "صور السبورة غير صالحة أو تجاوزت الحجم الإجمالي المسموح." }, 400, cors);
    }
    if (!message && !context && !imageInputs.length) return json({ error: "اكتب سؤالاً أو أرفق مادة دراسية أولاً." }, 400, cors);

    const system = [
      "أنت «علّمني يا مشاغبي»، معلّم مساعد للطلاب.",
      "هدفك الفهم لا إعطاء إجابة سريعة فقط. اشرح المصطلحات والخطوات بوضوح.",
      "لا تدّع أنك قرأت ملفاً لم يُرسل محتواه. لا تخترع أرقاماً أو اقتباسات أو معلومات.",
      "عندما يطلب الطالب الاقتصار على الملزمة، التزم بالنص المرفق ولا تضف خارجه.",
      modeInstructions[mode] || modeInstructions.chat
    ].join("\n\n");

    const history = Array.isArray(payload.history) ? payload.history.slice(-8) : [];
    const messages = [{ role: "system", content: system }];
    for (const item of history) {
      const role = item && item.role === "assistant" ? "assistant" : "user";
      const content = String(item && (item.content || item.text) || "").slice(0, 5000);
      if (content) messages.push({ role, content });
    }

    let userContent = message;
    if (context) userContent += "\n\n--- بداية المادة الدراسية ---\n" + context + "\n--- نهاية المادة الدراسية ---";
    if (mode === "whiteboard") {
      userContent += "\nحلّل الصورة المرفقة. استجب بصيغة JSON فقط كما هو محدد في تعليمات النظام. لا تضف عناوين وهمية؛ اجعل الرسم مساعداً لشرح المسألة.";
      const content = [{ type: "text", text: userContent }];
      imageInputs.forEach(image => content.push({ type: "image_url", image_url: { url: image, detail: "high" } }));
      messages.push({ role: "user", content });
    } else {
      messages.push({ role: "user", content: userContent });
    }

    if (cloudflareAI) {
      try {
        // Gemma 4 handles Arabic text, handwriting and multimodal whiteboard requests, with lower neuron usage for the free daily quota.
        const result = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
          messages,
          temperature: mode === "quiz" || mode === "flashcards" || mode === "whiteboard" ? 0.2 : 0.45,
          max_completion_tokens: mode === "whiteboard" ? 2200 : 3000,
          reasoning_effort: "low"
        });
        const reply = typeof result === "string"
          ? result
          : result && (result.response || result.output_text ||
            (result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content));
        if (!reply) return json({ error: "لم يرجع نموذج Cloudflare AI نصاً." }, 502, cors);
        return json({ reply: String(reply) }, 200, cors);
      } catch (error) {
        const detail = String(error && error.message || "");
        if (/quota|neuron|daily limit|rate limit|exceed/i.test(detail)) {
          return json({ error: "وصلت إلى الحصة المجانية اليومية للذكاء الاصطناعي. جرّب بعد تجدد الحصة اليومية." }, 429, cors);
        }
        return json({ error: "تعذر تشغيل نموذج Cloudflare AI حالياً. أعد المحاولة لاحقاً." }, 502, cors);
      }
    }

    const base = String(env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    let upstream;
    try {
      upstream = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.AI_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: env.AI_MODEL,
          messages,
          temperature: mode === "quiz" || mode === "flashcards" || mode === "whiteboard" ? 0.2 : 0.45,
          max_tokens: mode === "whiteboard" ? 2200 : 3000
        })
      });
    } catch {
      return json({ error: "تعذر الوصول إلى مزود الذكاء الاصطناعي." }, 502, cors);
    }

    let result;
    try { result = await upstream.json(); }
    catch { return json({ error: "استجابة غير مفهومة من مزود الذكاء الاصطناعي." }, 502, cors); }

    if (!upstream.ok) {
      const detail = result && result.error && result.error.message;
      return json({ error: detail || "فشل طلب مزود الذكاء الاصطناعي (" + upstream.status + ")." }, upstream.status, cors);
    }

    const reply = result && result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content;
    if (!reply) return json({ error: "لم يرجع مزود الذكاء الاصطناعي نصاً." }, 502, cors);
    return json({ reply: String(reply) }, 200, cors);
  }
};
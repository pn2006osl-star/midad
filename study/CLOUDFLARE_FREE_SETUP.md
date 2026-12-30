# تشغيل خادم مِشاغبي مجاناً على Cloudflare Workers AI

هذا الإعداد يستخدم Cloudflare Workers Free وWorkers AI، ولا يحتاج مفتاح OpenAI API أو وسيلة دفع.

## الحصة المجانية

- Workers Free: حتى 100,000 طلب Worker يومياً.
- Workers AI: 10,000 Neurons يومياً مجاناً.
- عند انتهاء حصة AI اليومية، تتوقف طلبات النموذج حتى تجدد الحصة. لا يتحول الحساب تلقائياً إلى خطة مدفوعة.
- النموذج `@cf/qwen/qwen3.8-27b` يدعم النص والصور، بما فيها صور السبورة.

## النشر الموصى به عبر Cloudflare Builds

1. افتح [Cloudflare Dashboard](https://dash.cloudflare.com/) وسجّل الدخول إلى حسابك المجاني.
2. افتح **Workers & Pages** ثم اختر **Create application**.
3. اختر **Connect to Git** ثم اربط GitHub عند الطلب.
4. اختر المستودع `pn2006osl-star/midad`.
5. اضبط اسم Worker على `mushaghibi-ai` ومجلد المشروع (Root directory) على `study`.
6. احتفظ بإعدادات البناء الافتراضية التي تقرأ `wrangler.toml`، ثم اختر **Save and Deploy**.
7. بعد نجاح النشر، انسخ عنوان Worker الذي ينتهي بـ `.workers.dev`.
8. افتح مِشاغبي → الإعدادات → ربط المعلّم الذكي، وضع رابط Worker ثم احفظ واختبر الاتصال. اترك رمز الدخول الإضافي فارغاً في هذا الإعداد المجاني.

Cloudflare Workers Builds يستطيع إنشاء صلاحية النشر وإدارتها من لوحة الحساب؛ لا تحتاج إلى وضع API Token في مستودع GitHub.

## ماذا أعدّ مسبقاً؟

- `ai-worker.js`: نقطة API مع فحص Origin والتحقق من المدخلات، وتتصل بنموذج Workers AI عبر الربط `AI`.
- `wrangler.toml`: يضبط الاسم وAI binding وOrigin الموقع.
- واجهة مِشاغبي تقبل رابط Worker ولا تشترط مفتاح مزود أو رمز وصول في الإعداد المجاني.

لا تنشئ Workers Paid ولا تفعّل أي ترقية مدفوعة. ابقَ على Workers Free؛ إذا وصلت إلى حد الاستهلاك اليومي، انتظر تجدد الحصة بدلاً من الترقية.

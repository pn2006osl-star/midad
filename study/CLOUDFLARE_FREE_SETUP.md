# تشغيل خادم مِشاغبي مجاناً على Cloudflare Workers AI

تستخدم هذه الخدمة Cloudflare Workers Free وWorkers AI بدلاً من Render أو مفتاح OpenAI API مدفوع.

## الحصة المجانية والحدود

- Workers Free: حتى 100,000 طلب Worker يومياً.
- Workers AI: حصة إجمالية 10,000 Neurons يومياً على الخطة المجانية.
- عند بلوغ الحصة، تُرفض طلبات AI حتى إعادة ضبط الحصة اليومية؛ لا يرقّي هذا الإعداد الحساب تلقائياً ولا يفعّل فوترة مدفوعة.
- النموذج الافتراضي `@cf/qwen/qwen3.8-27b` يدعم النص والصور.

قد تتغير الحصص والموديلات مستقبلاً؛ راجع صفحات Cloudflare الرسمية قبل الاستخدام المكثف.

## النشر التلقائي من GitHub

1. افتح Cloudflare Dashboard وأنشئ API Token بصلاحية **Workers Scripts: Edit** للحساب الذي سيستضيف Worker.
2. انسخ Account ID من لوحة Cloudflare.
3. في GitHub افتح المستودع `pn2006osl-star/midad` ثم Settings → Secrets and variables → Actions، وأضف:
   - `CLOUDFLARE_API_TOKEN`: التوكن الذي أنشأته.
   - `CLOUDFLARE_ACCOUNT_ID`: Account ID.
4. افتح تبويب Actions وشغّل **Deploy Mushaghibi AI (Cloudflare Free)**.
5. بعد نجاح النشر، انسخ عنوان Worker الذي يظهر في سجل النشر. غالباً يكون بالشكل `https://mushaghibi-ai.<your-subdomain>.workers.dev`.
6. في مِشاغبي افتح الإعدادات وأدخل عنوان Worker. لا تحتاج إلى `AI_API_KEY` أو مفتاح OpenAI. يمكن ترك رمز الدخول فارغاً في إعداد Cloudflare المجاني؛ الحماية الأساسية تقيد Origin للموقع، والحصة اليومية المجانية تحد الاستهلاك ولا تسمح بفوترة تلقائية.

للاستخدام الشخصي فقط بهذا الإعداد الافتراضي. إذا أردت فتح الخدمة لجمهور عام، أضف مصادقة أو حماية إضافية قبل مشاركة عنوان Worker.

## ملفات النشر

- `ai-worker.js`: API مع CORS والتحقق من الطلبات، ويدعم Cloudflare AI binding مباشرة.
- `wrangler.toml`: يفعّل AI binding ويحدد Origin الموقع.
- `.github/workflows/deploy-mushaghibi-ai.yml`: نشر يدوي أو تلقائي عبر Wrangler.

لا تضع API Tokens أو أي أسرار في ملفات GitHub أو داخل المحادثة.

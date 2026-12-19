# دليل النشر النهائي — إنتاج المذاق (الرقابة التشغيلية)

> التشغيل الحالي على المنفذ `3000` لا يزال على **SQLite** ولم يُعدَّل أو يُفعَّل النشر تلقائيًا.

## 1) متغيرات البيئة المطلوبة على Render (أو Railway)
- `NODE_ENV=production`
- `PORT=3000`
- `DATABASE_URL` ← رابط Neon **الإنتاجي** بصيغة `sslmode=verify-full` (داخل Secrets فقط).
- `PG_EXPECTED_ENDPOINT_MASK` ← معرّف Endpoint الإنتاجي المختصر لمنع ربط فرع خاطئ.
- `SESSION_SECRET` ← نص عشوائي بطول 32 حرفًا فأكثر (يُولَّد تلقائيًا في `render.yaml`).
- `APP_URL` ← رابط HTTPS الدائم (مثل `https://ops.yourdomain.com`).
- `CORS_ALLOWED_ORIGINS` ← نفس النطاق (ونطاقات ويب إضافية إن وُجدت). أصول Android (`https://localhost` و`capacitor://localhost`) مسموحة تلقائيًا.
- `ALLOW_IFRAME_EMBED=false`

## 2) خطوات الترحيل إلى فرع Neon الإنتاجي (بعد موافقتك فقط)
1. أخذ نسخة احتياطية من Neon وSQLite أولًا.
2. تشغيل سكربت الترحيل على فرع الإنتاج عند الاعتماد، ثم التحقق من أعداد الجداول (**33**) والفهارس (**36**) والعلاقات (**71**) والحسابات السبعة.
3. تفعيل الخدمة عبر `render.yaml` و`Dockerfile` (`server/pgProdServer.ts`) والتحقق من `/api/health`.

## 3) بناء APK الإنتاجي عبر GitHub Actions (`.github/workflows/android-apk.yml`)
لا توجد بيئة Java/Android SDK داخل هذه الحاوية، لذا يُبنى ملف APK الموقّع تلقائيًا على GitHub Actions بعد إضافة هذه الأسرار في المستودع:
- `VITE_API_BASE_URL` ← رابط HTTPS الدائم للخادم المنشور (إلزامي، ويرفض سير العمل البناء بدونه أو بـ HTTP/localhost).
- `ANDROID_KEYSTORE_BASE64` ← ملف Keystore الإنتاجي بصيغة Base64.
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

ثم شغّل Workflow يدويًا (`workflow_dispatch`) أو عبر Tag يبدأ بـ `v*` لتحميل `almathaq-ops-release-apk`.

## 4) النسخ الاحتياطي والاستعادة
- **من التطبيق:** `GET /api/admin/backup` (JSON بدون كلمات مرور مشفرة) و`POST /api/admin/restore`.
- **نسخة قراءة فقط لـ Neon:** `DATABASE_URL=... PG_EXPECTED_ENDPOINT_MASK=... npx tsx scripts/backup-neon-readonly.ts` (يحفظ في `private_backups/neon_exports/` مع بصمة SHA-256).
- **في Neon:** تفعيل Point-in-Time Restore من لوحة Neon.

## 5) التراجع الفوري (Rollback)
تبقى ملفات SQLite (`server.ts` و`server/db.ts` و`private_backups/restored/almathaq_restored.db`) سليمة دون تعديل للرجوع الفوري متى ما لزم.

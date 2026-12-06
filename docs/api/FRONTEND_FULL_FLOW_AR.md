# Print It — تسلسل العمليات للفرونت (من Auth حتى حالات الطلب)

**إلى:** فريق Frontend  
**الغرض:** دليل عملي لتسلسل المسارات من تسجيل الدخول حتى إنشاء الطلب والدفع وتغيير حالته.  
**مصادر الحقيقة (بالأولوية):**

| الأولوية | المصدر | الاستخدام |
|---|---|---|
| 1 | Runtime Swagger على السيرفر المستهدف | ما هو **منفَّذ ومتاح** الآن |
| 2 | `docs/api/openapi.yaml` | العقد المستهدف الكامل (قد يتضمن مسارات غير منفّذة) |
| 3 | هذا الملف | ترتيب الـflows وربط الشاشات وشرح التسلسل |

> القاعدة: أسماء الحقول والـenums من العقد/Swagger. لا ترسلوا أسعاراً من الفرونت؛ السيرفر يملك السعر والشحن والمخزون.

---

## 0) قواعد عامة قبل أي API

### Base URL

| البيئة | API | Swagger |
|---|---|---|
| **Deployed (Render)** | `https://print-it-g3bv.onrender.com/api/v1` | https://print-it-g3bv.onrender.com/api/docs |
| Local | `http://localhost:3003/api/v1` | `http://localhost:3003/api/docs` |

للتطوير المحلي يستخدم الباك إند المنفذ `3003`، وواجهة العميل `3002`، ولوحة الإدارة `3001`. لتوجيه واجهة العميل إلى الباك إند المحلي اضبطوا `VITE_PROXY_TARGET=http://localhost:3003` في إعدادات واجهة العميل. [إعدادات التشغيل والمستودعات](../../README.md#project-repositories)

### Session + Cookies
- المصادقة **Session Cookie** (`sid`)، ليست JWT في Local Storage.
- كل الطلبات: `credentials: 'include'`.
- يسمح السيرفر بأصل واحد عبر `FRONTEND_URL`. مثال التشغيل المحلي يضبطه على `http://localhost:3002` لواجهة العميل، والقيمة الافتراضية هي `http://localhost:3001`. استخدموا `localhost` في عنوانَي الواجهة والباك إند.

### CSRF (إجباري على الكتابة في الإنتاج)
1. `GET /auth/csrf-token` → `{ csrfToken }`
2. على `POST` / `PATCH` / `PUT` / `DELETE` أرسلوا الهيدر:  
   `X-CSRF-Token: <csrfToken>`
3. بعد **Login** خذوا CSRF جديداً (الجلسة تتجدد).
4. بعد Logout تخلّصوا من التوكن.
5. محلياً فقط: إذا `CSRF_DISABLED=true` يُتخطى التحقق — **لا تعتمدوا ذلك في الإنتاج**.

### المال (SYP)
كل المبالغ نص عشري بمكانين، مثال: `"150.00"`.  
الفرونت **لا** يحسب `total` النهائي للحفظ؛ يعرض ما يرجع من السيرفر.  
أجرة الشحن ثابتة من إعداد السيرفر `SHIPPING_FEE_SYP`.

### Idempotency-Key
مطلوب حسب العقد عند:
- `POST /orders` (Catalog checkout)
- `POST /orders/{id}/payment-attempts`

ولّدوه في الفرونت مرة لكل عملية منطقية:

```ts
const key = crypto.randomUUID(); // 8–128 حرف
```

- نفس العملية + نفس المحتوى → أرسلوا **نفس المفتاح** (retry آمن).
- عملية جديدة أو محتوى مختلف → **مفتاح جديد**.
- مفتاح الدفع **مختلف** عن مفتاح إنشاء الطلب.

### Mock payments (بيئة التطوير)
لكي يعمل `POST /orders/{id}/payment-attempts` يجب على السيرفر:

```env
MOCK_PAYMENTS_ENABLED=true
NODE_ENV=development
```

بدون ذلك الدفع المعطّل و`GET .../payment-attempts` يبقى `{ "data": [] }` إن لم تُنشأ محاولات.

---

## 1) Authentication — أول تسلسل

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant API as Backend
  FE->>API: GET /auth/csrf-token
  API-->>FE: csrfToken + Set-Cookie sid
  FE->>API: POST /auth/register (+ CSRF)
  API-->>FE: 201 user (CUSTOMER)
  FE->>API: POST /auth/verify-otp (+ CSRF)
  API-->>FE: 200 verified
  FE->>API: POST /auth/login (+ CSRF)
  API-->>FE: 200 user + session جديدة
  FE->>API: GET /auth/csrf-token (مجدداً)
  FE->>API: GET /auth/me
  API-->>FE: user { id, role, ... }
```

| خطوة | Method | Path | ملاحظات |
|---|---|---|---|
| 1 | GET | `/auth/csrf-token` | بداية الجلسة |
| 2 | POST | `/auth/register` | دائماً دور `CUSTOMER` |
| 3 | POST | `/auth/verify-otp` | تحقق الإيميل |
| 4 | POST | `/auth/resend-otp` | رد عام؛ فيه throttling |
| 5 | POST | `/auth/login` | يدوّر الـsession |
| 6 | GET | `/auth/csrf-token` | إلزامي بعد login |
| 7 | GET | `/auth/me` | معرفة الدور للشاشات |
| 8 | POST | `/auth/logout` | ينهي الجلسة |

**الأدوار:** `CUSTOMER` | `ADMIN`  
الفرونت يخفي/يظهر الشاشات حسب الدور، والسيرفر يفرض الصلاحيات فعلياً (`401` / `403`).

---

### إدارة الحساب واستعادة كلمة المرور

| العملية | الطلب | النتيجة |
|---|---|---|
| تعديل الملف الشخصي | `PATCH /auth/me` مع جلسة موثّقة وCSRF. أرسل `fullName` أو `phone` أو الاثنين. | `200` بنفس كائن المستخدم من `GET /auth/me`. رمز CSRF الحالي يبقى صالحاً. |
| تغيير كلمة المرور | `POST /auth/change-password` مع الجلسة وCSRF وحقلي `currentPassword` و`newPassword`. | `200` وإبطال جلسات الحساب. اطلب تسجيل دخول جديداً. |
| طلب أو إعادة إرسال الرمز | `POST /auth/forgot-password` بعد تهيئة CSRF في جلسة مجهولة مع `email`. | `202` عام لجميع العناوين. مدة الرمز 10 دقائق ومهلة إعادة الإرسال 60 ثانية. |
| إعادة تعيين كلمة المرور | `POST /auth/reset-password` مع CSRF وحقول `email` و`otp` و`newPassword`. | `200` وإبطال جلسات الحساب. تسجيل الدخول خطوة منفصلة. |

- رقم الهاتف عند التسجيل أو تعديله سلسلة بطول 7–20 محرفاً. يقبل الأرقام اللاتينية `0–9` وعلامة `+` اختيارية في البداية. عند تعديل الاسم فقط، احذف `phone` من الطلب حتى لو كان الرقم المسجّل بالتنسيق القديم.
- أرسل `otp` كسلسلة من ستّ خانات. أبقِ حقل تأكيد كلمة المرور داخل الواجهة، وطبّق سياسة التسجيل على كلمة المرور الجديدة بما فيها حد 72 بايت UTF-8.
- بعد تغيير كلمة المرور أو إعادة تعيينها، امسح حالة المستخدم وCSRF المخزّنة في الواجهة ثم وجّه المستخدم إلى تسجيل الدخول. بعد الترقية تحتاج الجلسات القديمة إلى تسجيل دخول مرة واحدة.
- استخدم `error.code` لإظهار الرسائل. من الحالات المهمة `PHONE_ALREADY_IN_USE` و`CURRENT_PASSWORD_INCORRECT` و`PASSWORD_UNCHANGED` و`INVALID_OR_EXPIRED_OTP` و`RATE_LIMIT_EXCEEDED`. [عقد إدارة الحساب وطريقة الاختبار](FRONTEND_ACCOUNT_RECOVERY.md)

---

## 2) مساران للشراء

```mermaid
flowchart LR
  A[Customer بعد Login] --> B{نوع الشراء}
  B --> C[Ready / Catalog]
  B --> D[Custom Manufacturing]
  C --> E[Cart بالمتصفح]
  E --> F[POST /orders]
  D --> G[Custom Request]
  G --> H[Admin Quote]
  H --> I[Accept Quote]
  I --> J[Order تُنشأ من السيرفر]
  F --> K[Order PENDING_PAYMENT]
  J --> K
  K --> L[Mock Payment]
  L --> M[Order CONFIRMED]
  M --> N[Admin يقدّم الحالات]
```

| المسار | أين السلة؟ | متى تنشأ Order؟ |
|---|---|---|
| Catalog (جاهز) | متصفح فقط — لا API للسلة | `POST /orders` |
| Custom | لا تدخل السلة | عند قبول الـQuote فقط |

**مهم للكتالوج (عقد + تنفيذ):**  
- إنشاء/تحديث variant الكتالوج: `fulfillmentMode: "IN_STOCK"` فقط.  
- Checkout الكتالوج يرفض غير `IN_STOCK` ويتحقق من المخزون (بدون حجز؛ الخصم عند دفع SUCCESS).  
- `MADE_TO_ORDER` يبقى لعناصر طلبات **Custom / Quote** فقط حسب العقد.

---

## 2.1) عقد openapi مقابل التنفيذ الحالي

| المجال | في `openapi.yaml` | منفَّذ في Runtime (Swagger المحلي/Render بعد النشر) |
|---|---|---|
| Auth | نعم | نعم |
| `GET /categories`, `GET /products`, `GET /products/{id}` | نعم | نعم |
| Admin catalog (products/variants/images) | نعم | نعم |
| Custom requests + quotes | نعم | نعم |
| `POST/GET/PATCH /orders` وقراءة محاولات الدفع | نعم | نعم |
| `POST /orders/{id}/payment-attempts` | نعم | دفع محاكى في `development` أو `test` مع `MOCK_PAYMENTS_ENABLED=true` |
| `GET/PATCH /admin/orders` (+ list/get) | نعم | نعم |
| Favorites `/favorites*` | نعم | متاح لحسابات `CUSTOMER` و`ADMIN` الموثّقة. كل حساب يدير قائمته الخاصة |
| Reviews `/order-items/{id}/reviews`, `/products/{id}/reviews` | نعم في العقد | **غير منفَّذ** — بعد `DELIVERED` لاحقاً |
| تاريخ حالات الطلب | مرفوض صراحة في العقد | لا يوجد endpoint للتاريخ |

**قاعدة الفرونت:** ابنوا على Runtime Swagger أولاً. أي مسار في `openapi.yaml` وغير ظاهر في `/api/docs` = مخطط وليس جاهزاً.

---

## 3) Admin — تجهيز الكتالوج (قبل أن يشتري العميل)

تسلسل إعداد المنتج الجاهز:

1. Login كـ `ADMIN` + CSRF جديد  
2. تصنيفات: `POST /admin/categories` (أو استخدام موجود)  
3. منتج: `POST /admin/products`  
4. متغير: `POST /admin/products/{id}/variants`  
   - `fulfillmentMode: "IN_STOCK"` فقط  
   - `stockQuantity` مناسب  
   - `estimatedProductionDays` يُترك null  
5. صور: `POST /admin/products/{id}/images` (JPEG/PNG/WebP، حتى 10 MiB)  
6. نشر المنتج عند توفر صورة + variant نشط (حسب قواعد الـPATCH للمنتج)

عرض الصور العامة: `GET /media/{key}`

تصفح العميل:
- `GET /categories` — أصناف نشطة فقط  
- `GET /products?page&limit&categoryId&search` — منتجات منشورة  
- `GET /products/{id}` — تفاصيل (غير المنشور → `404`)  
الـ variants العامة **بدون** `unitCost`.

---

## 4) Customer — Catalog Checkout (إنشاء طلب جاهز)

### A. قبل الطلب
- Login CUSTOMER  
- CSRF صالح  
- سلة محلية في الفرونت: `{ variantId, quantity }[]`  
- تجميع عنوان الشحن

### B. إنشاء الطلب

```http
POST /api/v1/orders
Cookie: sid=...
X-CSRF-Token: ...
Idempotency-Key: <uuid-لنفس-محاولة-الـcheckout>
Content-Type: application/json

{
  "items": [
    { "variantId": "<uuid>", "quantity": 2 }
  ],
  "shippingAddress": {
    "recipientName": "...",
    "phone": "...",
    "city": "...",
    "details": "...",
    "latitude": 33.5,
    "longitude": 36.2
  }
}
```

`latitude` / `longitude` اختياريان معاً (إما الاثنان أو لا شيء).

| نتيجة | المعنى |
|---|---|
| `201` | طلب جديد `PENDING_PAYMENT` |
| `200` | نفس Idempotency-Key + نفس المحتوى → replay لنفس الطلب |
| `409 IDEMPOTENCY_KEY_REUSED` | نفس المفتاح مع محتوى مختلف |
| `409 VARIANT_NOT_ORDERABLE` | غير نشط / ليس IN_STOCK |
| `409 INSUFFICIENT_STOCK` | الكمية أكبر من المخزون |
| `401` / `403` | غير مسجّل أو ليس CUSTOMER |

**لا ترسلوا** `unitPrice` / `shippingFee` / `total` — السيرفر يحسبها ويحفظها كـsnapshot.

### C. عرض طلباتي
- `GET /orders` — قائمة مع pagination  
- `GET /orders/{id}` — تفاصيل (مالك الطلب فقط؛ غير المالك → `404`)

### D. إلغاء قبل الدفع (عميل فقط)
```http
PATCH /orders/{id}
{ "status": "CANCELLED" }
```
مسموح فقط و`status === PENDING_PAYMENT`. غير ذلك → `409 INVALID_STATE`.

---

## 5) Custom Manufacturing — تسلسل كامل

```mermaid
flowchart TD
  A[CUSTOMER: POST custom-requests] --> B[SUBMITTED]
  B --> C[ADMIN: UNDER_REVIEW]
  C -->|NEEDS_INFO| D[العميل يعدّل ويعيد التقديم]
  D --> B
  C -->|REJECTED| E[نهاية]
  C -->|Create Quote| F[Request QUOTED / Quote SENT]
  F --> G[GET shipping-preview]
  G --> H{قرار العميل}
  H -->|Decline| I[Quote DECLINED - لا Order]
  H -->|Accept| J[Order PENDING_PAYMENT]
```

| من | ماذا | Endpoint تقريبي |
|---|---|---|
| Customer | إنشاء طلب | `POST /custom-requests` (+ مرفقات حسب العقد) |
| Customer | قائمة/تفاصيل | `GET /custom-requests`, `GET /custom-requests/{id}` |
| Customer | تعديل عند NEEDS_INFO | `PATCH /custom-requests/{id}` |
| Admin | مراجعة الحالة | `PATCH /admin/custom-requests/{id}` |
| Admin | إصدار عرض | `POST /admin/custom-requests/{id}/quotes` |
| Customer | تفاصيل العرض | `GET /quotes/{id}` |
| Customer | معاينة الشحن | `GET /quotes/{id}/shipping-preview` |
| Customer | قبول/رفض | `PATCH /quotes/{id}` |

عند القبول أرسلوا:
- `status: "ACCEPTED"`
- `shippingAddress`
- `expectedShippingFee` = نفس قيمة معاينة الشحن

إذا تغيّرت أجرة الشحن: `409 SHIPPING_PRICE_CHANGED` → اعرضوا السعر الجديد واطلبوا تأكيداً جديداً.

`estimatedCost` داخل الـQuote/AdminOrder **للإدارة فقط** — لا تعرضوه للعميل.

---

## 6) تسلسل الطلب الصحيح (إنشاء → دفع → تنفيذ)

> **مهم:** الأدمن **لا يستطيع** تغيير الحالة وأمر الطلب ما زال `PENDING_PAYMENT`.  
> لازم العميل يدفع أولاً (`SUCCESS`) حتى يصير `CONFIRMED`، وبعدها يبدأ تسلسل الأدمن.

### الخطوة 1 — إنشاء الطلب (CUSTOMER)
```http
POST /api/v1/orders
Idempotency-Key: <uuid-checkout>
X-CSRF-Token: ...
```
النتيجة: Order بحالة **`PENDING_PAYMENT`**

### الخطوة 2 — الدفع (CUSTOMER فقط، نفس مالك الطلب)
```http
POST /api/v1/orders/{orderId}/payment-attempts
Idempotency-Key: <uuid-payment>   ← مفتاح جديد مختلف عن checkout
X-CSRF-Token: ...
Cookie: جلسة CUSTOMER

{
  "testScenario": "SUCCESS"
}
```

| `testScenario` | Payment | حالة الطلب بعدها |
|---|---|---|
| `SUCCESS` + مخزون كافٍ | `SUCCEEDED` | **`CONFIRMED`** ← من هنا يبدأ الأدمن |
| `SUCCESS` + نقص مخزون | لا نجاح | يبقى `PENDING_PAYMENT` + `409 OUT_OF_STOCK` |
| `FAILURE` | `FAILED` | يبقى `PENDING_PAYMENT` (أعد المحاولة) |

قائمة المحاولات: `GET /orders/{id}/payment-attempts`  
- `{ "data": [] }` = لم تُنشأ أي محاولة بعد (الـ GET سليم).  
- بعد `POST` ناجح يظهر عنصر بحالة `SUCCEEDED` أو `FAILED`.

استجابة الدفع الناجح حسب العقد: جسم فيه `attempt` + `order` (الحالة `CONFIRMED`).

### الخطوة 3 — الإلغاء قبل الدفع فقط (CUSTOMER)
إذا لم يدفع بعد:
```http
PATCH /api/v1/orders/{orderId}
{ "status": "CANCELLED" }
```
يعمل **فقط** من `PENDING_PAYMENT`. بعد `CONFIRMED` الإلغاء من العميل غير مسموح.

### الخطوة 4 — تنفيذ الطلب (ADMIN بعد الدفع)
بعد أن يصبح الطلب `CONFIRMED`:

```http
PATCH /api/v1/admin/orders/{orderId}
{ "status": "IN_PROGRESS" }   // أو READY_FOR_DELIVERY / SHIPPED / DELIVERED حسب الترتيب
```

التسلسل الإلزامي بعد الدفع:

```text
1) PENDING_PAYMENT     ← إنشاء الطلب
2) CONFIRMED           ← دفع SUCCESS (CUSTOMER)   ★ لا تتخطّوا هذه الخطوة
3) IN_PROGRESS         ← Admin
4) READY_FOR_DELIVERY  ← Admin
5) SHIPPED             ← Admin
6) DELIVERED           ← Admin
```

اختصار مسموح للكتالوج المخزّن فقط:

```text
CONFIRMED → READY_FOR_DELIVERY
```
(فقط إذا **كل** عناصر الطلب `IN_STOCK`؛ يتجاوز `IN_PROGRESS`)

### أخطاء شائعة تجعل التسلسل «ما يزبط»

| ماذا فعلت | النتيجة | الحل |
|---|---|---|
| Admin يحاول `IN_PROGRESS` والطلب `PENDING_PAYMENT` | `409 INVALID_STATE` | ادفع `SUCCESS` أولاً كـ CUSTOMER |
| دفعت بجلسة ADMIN | غالباً `403` | ادفع بجلسة **CUSTOMER** مالك الطلب |
| نسيت `Idempotency-Key` على الدفع | `400` | أرسل مفتاح 8–128 حرف |
| قفزت من `CONFIRMED` إلى `SHIPPED` | `409 INVALID_STATE` | خطوة بخطوة حسب الجدول أعلاه |
| `FAILURE` ثم تعتقد أن الطلب تأكد | ما زال `PENDING_PAYMENT` | أعد الدفع بـ `SUCCESS` ومفتاح جديد أو نفس مفتاح نفس المحاولة |

```mermaid
flowchart TD
  A[CUSTOMER: POST /orders] --> B[PENDING_PAYMENT]
  B -->|CUSTOMER يلغي| X[CANCELLED]
  B -->|CUSTOMER: POST payment SUCCESS| C[CONFIRMED]
  B -->|CUSTOMER: payment FAILURE| B
  C -->|ADMIN| D[IN_PROGRESS]
  D -->|ADMIN| E[READY_FOR_DELIVERY]
  C -->|ADMIN إذا الكل IN_STOCK| E
  E -->|ADMIN| F[SHIPPED]
  F -->|ADMIN| G[DELIVERED]
```

الاستجابة للأدمن من نوع **AdminOrder** وقد تتضمن `estimatedCost` — لا تعرضوه في واجهة العميل.

---

## 7) إشعارات حالة الطلب

بعد انتقال ناجح ينفذه الأدمن لطلب كتالوج أو طلب مخصص، يحفظ الخادم إشعاراً عربياً لصاحب الطلب داخل معاملة تحديث الحالة نفسها.

- `GET /notifications?page=1&limit=20` يعيد `{ data, pagination }` من الأحدث إلى الأقدم. يحتوي كل عنصر على `id` و`orderId` و`type` و`title` و`message` و`readAt` و`createdAt`. قيمة `type` هي `ORDER_STATUS_CHANGED`.
- `GET /notifications/unread-count` يعيد `{ count }` ويمكن استدعاؤه كل 30 إلى 60 ثانية.
- `PATCH /notifications/{id}/read` يعيد الإشعار ويحافظ على وقت القراءة الأول عند التكرار. معرّف إشعار مستخدم آخر يعيد `404`.
- `PATCH /notifications/read-all` يعيد `{ updatedCount }` لعدد إشعارات المستخدم الحالي التي تغيّرت.

تستخدم العمليات جلسة المستخدم الموثقة. أرسل `X-CSRF-Token` من الجلسة بعد تسجيل الدخول مع طلبي `PATCH` واترك الجسم فارغاً. مسارات الخادم تعمل بشكل مستقل عن واجهة المستخدم، ولم يُتحقّق من الربط بالواجهة. [عقد الإشعارات والأمثلة](API_HANDOFF.md#persistent-in-app-notifications)

## 8) جدول شاشات مقترح × APIs

### موقع العميل
| شاشة | APIs أساسية |
|---|---|
| Register / OTP / Login | `/auth/*` |
| Catalog / تفاصيل منتج | `GET /categories`, `GET /products`, `GET /products/{id}`, `/media/{key}` |
| Cart (محلي) | لا endpoint |
| Checkout | `POST /orders` + Idempotency-Key |
| My Orders | `GET /orders`, `GET /orders/{id}` |
| Cancel unpaid | `PATCH /orders/{id}` `{status:CANCELLED}` |
| Pay (demo) | `POST /orders/{id}/payment-attempts` |
| Custom Request | `/custom-requests*` |
| Quote accept | `/quotes/{id}`, shipping-preview, PATCH قبول |

### لوحة الأدمن
| شاشة | APIs أساسية |
|---|---|
| Users | `GET /admin/users` |
| Categories / Products / Variants / Images | `/admin/categories*`, `/admin/products*`, `/admin/variants*` |
| Custom Requests + Quotes | `/admin/custom-requests*` + quotes |
| Orders list / detail | `GET /admin/orders`, `GET /admin/orders/{id}` |
| Fulfillment | `PATCH /admin/orders/{id}` |

---

## 9) أخطاء شائعة يجب دعمها في UI

| code / HTTP | متى يظهر | سلوك مقترح |
|---|---|---|
| `CSRF_TOKEN_INVALID` 403 | نسيت التوكن أو بعد login قديم | أعد جلب CSRF وأعد المحاولة |
| `VALIDATION_ERROR` 400 | حقول ناقصة/خاطئة | أظهر `details.fields` |
| `UNAUTHORIZED` 401 | لا جلسة | وجّه لصفحة Login |
| `FORBIDDEN` 403 | دور خاطئ | أخفِ الشاشة / رسالة صلاحيات |
| `IDEMPOTENCY_KEY_REUSED` 409 | أعدت استخدام مفتاح مع body مختلف | ولّد مفتاحاً جديداً لهذه العملية |
| `INSUFFICIENT_STOCK` / `OUT_OF_STOCK` 409 | نقص مخزون | حدّث السلة/الكمية |
| `VARIANT_NOT_ORDERABLE` 409 | variant غير قابل للطلب | احذفه من السلة |
| `INVALID_STATE` 409 | انتقال حالة غير مسموح | حدّث حالة الطلب من السيرفر |
| `SHIPPING_PRICE_CHANGED` 409 | تغيّر رسم الشحن عند قبول Quote | اعرض السعر الجديد وأعد التأكيد |
| `RATE_LIMIT_EXCEEDED` 429 | resend OTP وغيره | احترم `Retry-After` |

شكل الخطأ العام:

```json
{
  "error": {
    "code": "INVALID_STATE",
    "message": "...",
    "details": {}
  }
}
```

---

## 10) Checklist سريع للفرونت

1. عميل API واحد: `credentials: 'include'` + CSRF على الكتابة (إلا بيئة CSRF_DISABLED المحلية).  
2. بعد login: CSRF جديد + `/auth/me` لتوجيه CUSTOMER/ADMIN.  
3. السلة محلية؛ checkout يرسل فقط `variantId` + `quantity` + عنوان.  
4. Idempotency-Key منفصل لكل Checkout ولكل Payment.  
5. تسلسل الحالات: إنشاء → دفع SUCCESS → ثم Admin advances — لا تتخطّوا الدفع.  
6. لا تعرضوا `estimatedCost` / `unitCost` في واجهة العميل.  
7. استخدموا مسارات Favorites الموثقة في Runtime Swagger. مسارات Reviews وإعادة الطلب المخصص ما زالت ضمن العقد المستهدف.
8. قبل الربط: قارنوا المسار مع `/api/docs` على Render أو local.

---

## 11) مراجع إضافية داخل المستودع

- [إعدادات Auth وCSRF وCORS](../../README.md#local-setup)
- [مراجعة توافق الواجهة](../submission/API_COMPATIBILITY.md)
- [العقد المستهدف الكامل](openapi.yaml)
- Runtime (Render): https://print-it-g3bv.onrender.com/api/docs  
- Runtime (local): `http://localhost:3003/api/docs`

### ملاحظة توافق العقد
يُرجع `GET /orders` قيمة `pagination.total` كعدد صحيح في التنفيذ الحالي، ويعرّفها العقد المستهدف كنص عشري عبر مخطط `Pagination` المشترك. تبقى مسارات المراجعات وإعادة الطلب المخصص ضمن العقد المستهدف. [مراجعة توافق الواجهة](../submission/API_COMPATIBILITY.md)

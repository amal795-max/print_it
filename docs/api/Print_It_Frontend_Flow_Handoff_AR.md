# Print It | Frontend & UI/UX Flow Handoff

**إلى:** فريق Frontend وUI/UX  
**التاريخ:** 2 كانون الأول 2026  
**الغرض:** توحيد فهم User Flow وBusiness Rules والصفحات الأساسية حتى يكون الربط مع الـAPI واضح.

> هاد المستند بيشرح الـ**Flow**، مو بديل عن الـAPI Contract. أسماء الحقول والـEndpoints والـEnums الدقيقة مصدرها `docs/api/openapi.yaml`. الـRuntime Swagger بيأكد شو متاح بالنسخة المشغّلة. ممكن العقد يتضمن ميزات مخطط إلها ولسا ما اتنفذت.

---

## 1) الفكرة العامة: مساران للشراء

| Ready Products | Custom Manufacturing |
|---|---|
| منتجات جاهزة: Catalog → Product → Cart → Checkout → Order | طلب تصنيع: Custom Request → Admin Review → Quote → Accept → Order |
| بتنشأ الـOrder عند إتمام Checkout | بتنشأ الـOrder **فقط عند قبول الـQuote** |

**القاعدة الأهم:** الـCustom Request **ما بتدخل بالسلة**. هي طلب تصنيع لازم يراجعه الأدمن ويصدر له عرض سعر أولاً. بالنهاية المسارين بيستخدموا **My Orders / Payment**.

```mermaid
flowchart LR
  A[Customer] --> B{نوع الشراء}
  B --> C[Ready Products]
  C --> D[Cart + Checkout - Planned]
  B --> E[Custom Request]
  E --> F[Admin Review]
  F --> G[Quote]
  G --> H[Customer Accepts]
  H --> I[Order]
  D --> I
  I --> J[Payment / My Orders]
```

## 2) Authentication & Sessions

- Register بالإيميل → Verify Email OTP → Login.
- الأدوار الأساسية: `CUSTOMER` و`ADMIN`؛ شاشة الأدمن منفصلة حسب الدور.
- الـBackend يستخدم **Session Cookies** وليس JWT في Local Storage. الـFrontend ترسل Cookies مع الطلبات (`credentials: 'include'` أو ما يعادلها).
- العمليات التي تعدل البيانات (`POST`/`PATCH`/...) تحتاج **CSRF Token** حسب العقد.
- بعد Login، خذوا **CSRF Token جديد** لأن جلسة الدخول ممكن تتجدّد.
- الـBackend مسؤولة عن Authorization؛ إخفاء الزر بالواجهة مو بديل عن الحماية.

---

## 3) Custom Manufacturing — User Flow

### A. Customer: تقديم طلب تصنيع

1. يعمل Login، ويفتح **Create Custom Request**.
2. يعبي وصف القطعة، الكمية، القياسات إن لزمت، والمادة/اللون المفضلين، ويرفع **1–5 صور**.
3. يعمل Submit فتكون الحالة `SUBMITTED`.
4. يقدر يشوف طلباته من **My Custom Requests** مع التفاصيل والمرفقات المسموحة.

**ملاحظة:** `preferredMaterial` و`preferredColor` تفضيلات من العميل؛ **مو** المواصفات النهائية المعتمدة. الـQuote بتحدد مادة التصنيع المقترحة من الأدمن.

### B. Admin: مراجعة الطلب

1. يشوف الطلبات من **Custom Requests Dashboard**.
2. يبدأ المراجعة: `SUBMITTED → UNDER_REVIEW`.
3. بعدين ممكن يختار:
   - `NEEDS_INFO` مع `reviewNote` لطلب تفاصيل إضافية.
   - `REJECTED` مع `rejectionReason` لرفض الطلب.
   - **Create Quote** لما الطلب بحالة `UNDER_REVIEW`.
4. إذا طلب معلومات، العميل يعدّل ويعيد التقديم: `NEEDS_INFO → SUBMITTED`، وبعدها تبدأ مراجعة جديدة.

### C. Admin: إصدار Quote

- يحدد المادة المعتمدة، الكمية، سعر القطعة، ومدة التصنيع المتوقعة.
- عند إصدار عرض السعر: `CustomRequest.status = QUOTED` و`Quote.status = SENT`.
- صلاحية الـQuote **7 أيام**.
- الحقل الداخلي `estimatedCost` خاص بالإدارة، **ممنوع يظهر للعميل**.

### D. Customer: قبول/رفض العرض

1. يفتح **Quote Details**.
2. يشوف معلومات العرض والسعر، ثم **Shipping Preview**: Subtotal + Shipping Fee + Total.
3. إذا رفض: `Quote.status = DECLINED`، **ولا تنشأ Order**.
4. إذا وافق: يرسل Shipping Address وتأكيد أجرة الشحن `expectedShippingFee` حسب الـSchema؛ تنشأ **Order واحدة** بحالة `PENDING_PAYMENT`.
5. إذا تغيّرت أجرة الشحن: `409 SHIPPING_PRICE_CHANGED` → اعرضوا السعر الجديد واطلبوا موافقة جديدة.
6. تكرار القبول الصحيح بيرجع نفس الـOrder، مو طلب جديد.

**شحن الـMVP:** تكلفة ثابتة يحددها الـBackend من الإعدادات؛ **لا يوجد** حساب مسافة GPS أو Shipping Zones أو شركة شحن فعلية. سعر الديمو المحلي المتفق عليه `300.00` وفق وحدة SYP المعتمدة للديمو؛ لا تحسبوا الأسعار النهائية داخل الـFrontend.

### E. Customer: Orders & Mock Payment

- بعد القبول: `Order = PENDING_PAYMENT`، وتظهر في **My Orders** مع العناصر، العنوان، Subtotal، Shipping Fee، Total.
- الدفع الحالي **MOCK/DEMO فقط**، بدون تحويل أي أموال:
  - تجربة `SUCCESS` → `Payment = SUCCEEDED` و`Order = CONFIRMED`.
  - تجربة `FAILURE` → `Payment = FAILED` و`Order` تبقى `PENDING_PAYMENT`.
- الـFrontend ما ترسل سعر الدفع لتحدد المبلغ؛ الـBackend بتقرأ المبلغ المخزّن بالـOrder.
- لا تعرضوا Mock Payment كوسيلة دفع حقيقية، وتأكدوا من تفعيلها محلياً فقط.

```mermaid
flowchart TD
  A[Customer: SUBMITTED] --> B[Admin: UNDER_REVIEW]
  B -->|Needs info| C[NEEDS_INFO]
  C -->|Customer resubmits| A
  B -->|Reject| D[REJECTED]
  B -->|Issue quote| E[Request QUOTED / Quote SENT]
  E --> F[Shipping Preview]
  F --> G{Customer decision}
  G -->|Decline| H[Quote DECLINED: No order]
  G -->|Accept| I[Quote ACCEPTED: Create Order]
  I --> J[Order PENDING_PAYMENT]
  J --> K{Mock payment}
  K -->|Failure| L[Payment FAILED; Order still pending]
  L --> K
  K -->|Success| M[Payment SUCCEEDED; Order CONFIRMED]
```

---

## 4) Statuses — كل كيان إله حالة مستقلة

| Entity | الحالات المهمة للـFlow | انتبهوا |
|---|---|---|
| **Custom Request** | `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_INFO`, `REJECTED`, `QUOTED` | `QUOTED` تعني صدر عرض، **مو** أنه انقبل أو اندفع |
| **Quote** | `SENT`, `ACCEPTED`, `DECLINED`, `EXPIRED` | `EXPIRED` ممكن ترجع كـEffective Status حسب وقت انتهاء الصلاحية |
| **Order** | `PENDING_PAYMENT`, `CONFIRMED` ضمن الـFlow الحالي | قد توجد حالات تنفيذ/توصيل إضافية بالعقد؛ تحققوا من المتاح |
| **Payment Attempt** | `SUCCEEDED`, `FAILED` بالمحاكاة | `SUCCESS`/`FAILURE` قيم **طلب المحاكاة** وليست قيم الـStatus المخزّن |

مثال طبيعي بعد قبول العرض:

```text
CustomRequest.status = QUOTED
Quote.status         = ACCEPTED
Order.status         = PENDING_PAYMENT
```

**الـFrontend لا تغيّر أي Status مباشرة بشكل حرّ.** استخدموا الـOperations المحددة بالعقد؛ السيرفر يتحقق من الانتقالات المسموحة.

---

## 5) Ready Products — المسار المستهدف

**Home / Catalog → Categories → Product Details → Options → Cart → Checkout → Shipping Address → Order → Payment → My Orders**

- تصفح المنتجات والتصنيفات وتفاصيل المنتج ومتغيراته مثل اللون حسب بيانات الكتالوج.
- Favorites للمستخدمين المسجّلين فقط ضمن النطاق المتفق عليه.
- Cart/Checkout **خاصة بالمنتجات الجاهزة**، وليست لطلبات التصنيع المخصص.
- السعر النهائي والمخزون لازم يعتمدوا على حساب الـBackend.

> **حالة الجاهزية:** هاد Flow مستهدف. لا تعتبروا Cart وReady Checkout وكل Catalog/Favorites Endpoints جاهزة لمجرد ذكرها هون. حتى الآن وصلنا تأكيد تنفيذ Categories وبعض بنية الكتالوج؛ افحصوا Swagger أو اسألوا فريق Backend عن باقي الميزات.

---

## 6) الصفحات المقترحة

| Customer Website | Admin Dashboard |
|---|---|
| Register / Verify Email / Login | Login حسب الدور |
| Home / Catalog / Categories / Product Details | Custom Requests List |
| Favorites (بحسب جاهزية API) | Custom Request Details + Attachments |
| Cart / Checkout (مستهدف لاحقاً) | Review / Needs Info / Reject |
| Create Custom Request | Create Quote |
| My Custom Requests / Request Details | إدارة المنتجات والطلبات الإضافية حسب جاهزية الـAPI |
| Quote Details / Shipping Preview / Accept / Decline | |
| My Orders / Order Details / Payment Attempts | |
| Demo Payment (موسومة بوضوح) | |

**UI states يلي لازم تنرسم:** Loading، Empty، Validation errors، Session expired، CSRF failure، `NEEDS_INFO`، Quote expired، Shipping price changed، Payment failed، Not found/unauthorized.

---

## 7) مراجع الـAPI والربط

| المرجع | دوره |
|---|---|
| `docs/api/openapi.yaml` | **العقد الأساسي**: أسماء الحقول وDTOs وEnums والاستجابات والأخطاء |
| `docs/api/API_HANDOFF.md` | تعليمات الربط والتسليم للواجهة |
| `http://localhost:3002/api/docs` | **Runtime Swagger**: العمليات المتاحة بالنسخة المشغّلة محلياً |

**مهم:** الـCanonical OpenAPI ممكن يحتوي Endpoints مخططة ولسا غير منفّذة. اعتمدوا العقد لفهم الاتفاق، وRuntime Swagger/تأكيد Backend لمعرفة شو جاهز للتكامل الآن.

### Endpoints الأساسية لمسار التصنيع

```text
POST  /api/v1/custom-requests
GET   /api/v1/custom-requests
GET   /api/v1/custom-requests/{id}
PATCH /api/v1/custom-requests/{id}

GET   /api/v1/admin/custom-requests
GET   /api/v1/admin/custom-requests/{id}
PATCH /api/v1/admin/custom-requests/{id}
POST  /api/v1/admin/custom-requests/{id}/quotes

GET   /api/v1/quotes/{id}
GET   /api/v1/quotes/{id}/shipping-preview
PATCH /api/v1/quotes/{id}

GET   /api/v1/orders
GET   /api/v1/orders/{id}
GET   /api/v1/orders/{id}/payment-attempts
POST  /api/v1/orders/{id}/payment-attempts  # MOCK ONLY
```

> آخر أربع عمليات Orders/Payments مذكورة وفق **آخر تقرير تنفيذ**؛ تأكدوا أنها موجودة بالـRuntime Swagger في النسخة المتاحة لكم. شكل Request Body وHeaders وIdempotency Key يُؤخذ من العقد.

---

## 8) طريقة التنسيق بين الفرق

1. **UI/UX** تحدد الشاشات والانتقالات وحالات Loading/Empty/Error.
2. **Frontend** ترتب الصفحات حسب هالـFlow وتستخدم OpenAPI لأسماء الحقول والقيم المسموحة.
3. **Backend** تؤكد جاهزية الـEndpoints وقواعد الحالات والصلاحيات.
4. أي اختلاف بين التصميم والعقد نحسمه سوا **قبل التنفيذ**، بدل ما نفترض API غير موجودة.
5. تجربة المسار النهائي: **Customer → Custom Request → Admin Review → Quote → Accept → Order → Mock Payment**.

---

### الخلاصة السريعة

- **Ready Products:** Catalog → Cart → Checkout → Order.
- **Custom Manufacturing:** Custom Request → Admin Review → Quote → Accept → Order.
- **المشترك:** My Orders + Demo Payment.
- **مرجع القيم والطلبات الفعلية:** `docs/api/openapi.yaml` + Runtime Swagger.

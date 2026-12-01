# Print It — قاعدة البيانات v1.4 (تصميم للمراجعة)

**PostgreSQL، Modular Monolith.** يتضمن المخطط الحالي 12 جدول تطبيق. يضيف التصميم v1.4 جدول المفضّلة ليصبح الجدول الثالث عشر عند تنفيذ Migration لاحقة. الـCart عند الفرونت؛ Redis مستهدف للـSessions والـOTP (خارج مخطط PostgreSQL). ما في `order_status_history`، ولا `user_addresses`، ولا `notifications`، ولا `quote_items` بالـMVP.

استثناءات التنفيذ في الـMVP: نخزّن تجزئة الـOTP وتاريخ انتهائها في PostgreSQL، ونحتفظ بقيد فريد على رقم الهاتف مؤقتًا للتوافق مع التسجيل الحالي.

## تسميات الحقول المالية

- جميع أسعار قاعدة البيانات: `NUMERIC(12,2)` مع `CHECK >= 0`، وبالعملة الوحيدة `SYP`.
- حقل JSON يخرج **كنص** فيه خانتان عشريتان (مثال: `"150.00"`)، لتجنب مشاكل float في JavaScript.
- `product_variants.price`: سعر البيع للوحدة؛ `unit_cost`: تكلفة تصنيع تقديرية للوحدة **للأدمن فقط**.
- `quotes.unit_price`: سعر البيع للوحدة، شامل التصميم والتصنيع؛ `quotes.estimated_cost`: تكلفة تنفيذ **الطلب كله** (تقديرية للأدمن فقط)، و`quotes.total = unit_price × quantity`، **بدون شحن**.
- `order_items.estimated_cost`: تكلفة تقديرية **لكامل السطر** وSnapshot وقت الشراء، وليست تكلفة الوحدة.
- `orders.shipping_fee`: رسم ثابت من إعدادات السيرفر وقت إنشاء Order، يُخزّن Snapshot، ويُضاف مرة واحدة: `orders.total = subtotal + shipping_fee`.
- لا يوجد `design_fee` منفصل، ولا حساب ربح مخزّن؛ التقارير المستقبلية تُحسب من سعر البيع وSnapshot التكاليف.

## عنوان التوصيل (النسخة المعتمدة للـMVP)

- عمود `orders.shipping_address` من نوع `JSONB` ويُخزّن **نسخة ثابتة من عنوان الشراء**، ولا يحتاج جدول عناوين ولا ستة أعمدة إضافية.
- الحقول المطلوبة داخل JSONB: `recipientName`، `phone`، `city`، `details` (النص `details` يشمل الحي والشارع والبناء والطابق).
- الحقول الاختيارية: `latitude` و`longitude`، **توجدان معًا أو تُحذفان معًا**؛ لا تُقبل قيمة واحدة أو `null`.
- لا يوجد `street` أو `district` أو `region` كحقول مستقلة في العنوان. ولا يُستخدم `fullName` بدل `recipientName` لعنوان التسليم (مع بقائه في بيانات المستخدم عند الحاجة).
- التحقق من البنية والأنواع والحدود الرقمية يتم عبر DTO / Service في NestJS؛ SQL الحالي يتحقق فقط أن قيمة العمود كائن JSONB. عند إنشاء Order تُحفظ البيانات كـSnapshot، والـShipping fee ثابتة ولا تعتمد على إحداثيات الخريطة.

## العلاقات الأساسية وقيود SQL

- `categories` 1→N `products`، وكل Product اختياريًا له Category واحدة.
- `products` 1→N `product_variants` و1→N `product_images`، الصور **مشتركة** لكل Variants.
- `users` 1→N `custom_requests`، 1→N `orders`، و1→N `quotes` بصفته Admin محضّر العرض.
- `custom_requests` 1→N `request_attachments`، و1→0..1 `quotes` مع `UNIQUE(quotes.request_id)`.
- `custom_requests.preferred_material` و`custom_requests.preferred_color` تفضيلات نصية اختيارية للعميل، حتى 120 محرفًا لكل حقل. يمكن أن يصف تفضيل اللون عدة ألوان. تُعتمد مواصفات التصنيع بعد مراجعة الطلب.
- `custom_requests.source_request_id` علاقة ذاتية اختيارية (Reorder). لا إنشاء Reorder إلا من Custom Order لها حالة `DELIVERED` أو `CANCELLED` وصاحبها نفس المستخدم؛ نسخ البيانات/الصور إلى Request جديدة ثم Quote جديدة؛ لا نعيد استخدام Quote السابقة.
- `orders` 1→N `order_items` و1→N `payment_attempts`.
- `order_items.product_variant_id` و`quote_id`: **XOR**، أحدهما غير NULL والآخر NULL؛ Quote تُشترى مرة واحدة فقط (`UNIQUE(quote_id)`).
- `order_items` 1→0..1 `order_item_reviews` عبر `UNIQUE(order_item_id)`، والتقييم فقط إذا Order بحالة `DELIVERED` ومن صاحبها.
- `payment_attempts`: `UNIQUE(order_id, idempotency_key)` وفهرس فريد مشروط لمحاولة `SUCCEEDED` واحدة لكل Order.
- `product_variants`: `IN_STOCK` مع كمية صحيحة غير سالبة، أو `MADE_TO_ORDER` مع `stock_quantity=0` و`estimated_production_days` صالح. قيد يمنع تكرار `(product_id, material, color)` بعد تطبيع النص.

## مفضّلة المنتجات (v1.4)

- يربط `user_favorite_products` المستخدم بالمنتج. المفتاح الأساسي المركّب `(user_id, product_id)` يضمن حفظ المنتج مرة واحدة لكل مستخدم. يسجّل `created_at` وقت الحفظ الأول باستخدام `TIMESTAMPTZ NOT NULL DEFAULT now()`، وتكرار الإضافة يبقي هذا الوقت كما هو.
- يستخدم المفتاحان الخارجيان `ON DELETE CASCADE` لحذف صفوف المفضّلة عند حذف المستخدم أو المنتج فعليًا. يساعد فهرس `product_id` في العثور على الصفوف التابعة للمنتج عند الحذف.
- تُضاف المنتجات النشطة فقط. عند تعطيل منتج يبقى محفوظًا ويُخفى من القائمة حتى إعادة تفعيله، ويمكن للمستخدم إزالته من مفضّلته وهو معطّل. تُرتّب النتائج من الأحدث حفظًا، ثم حسب معرّف المنتج تصاعديًا عند تساوي الوقت.

## ما يجب تطبيقه في NestJS وليس بـCHECK محلي فقط

1. كل `CustomRequest` مرسلة لها 1–5 صور بعد الإضافة أو التعديل (القيود عبر جدول آخر).
2. Quote واحدة لكل Request، نفس `quantity` المقبولة، وصلاحية 7 أيام.
3. فحص أن `orders.subtotal` يطابق مجموع `order_items.line_total`، وأن الطلب له عنصر واحد على الأقل، وأن مصدر كل Item يطابق `orders.source`.
4. التحقق من الملكية والصلاحيات ومنع تغيير الحالات خارج انتقالاتها المسموحة.
5. عند نجاح Mock Payment: قفل Order والتحقق من Stock، وخصم الكميات بشكل ذري وترتيب ثابت، وإضافة Attempt ناجحة وتغيير Order إلى `CONFIRMED` **ضمن Transaction واحدة**. عند نفاد المخزون يرجع `409 OUT_OF_STOCK` بلا خصم ولا Attempt ناجحة.
6. إلغاء Order قبل الدفع فقط، ولا إعادة فتح Order ملغاة؛ Reorder تنشئ Request جديدة.
7. تاريخ الدفع والشحن: حالة Order الحالية فقط (لا Timeline تاريخية في قاعدة البيانات).
8. حذف صور Reorder من الطلب الجديد **لا يحذف الملف الأصلي**: إما نسخ الملفات بمعرفات مستقلة أو تتبع مراجع التخزين بشكل آمن.

## ملاحظة على الـERD

مخطّطا [Mermaid](Print_It_ERD_v1_4.mmd) و[Draw.io](Print_It_ERD_v1_4_Editable.drawio) يوثّقان التصميم v1.4. يتكوّن ملف Draw.io من أربع صفحات بصفوف قابلة للتعديل للأعمدة والأنواع والقيود، ويظهر جدول المفضّلة في صفحتي المخطّط العام والكاتالوغ. ملف [SQL](schema_review.sql) مرجع للمراجعة، وتنفيذ جدول المفضّلة يتطلّب Migration لاحقة في TypeORM.

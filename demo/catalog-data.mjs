import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

export const counts = ['20', '50', '100', '200'];
const categories = {
  desk: {
    name: 'Desk & Tech',
    slug: 'printit-demo-desk-tech',
    reuse: ['desk-tech', 'desk-accessories', 'office'],
  },
  home: {
    name: 'Home Accessories',
    slug: 'printit-demo-home',
    reuse: ['home-accessories', 'home-decor', 'home'],
  },
  parts: {
    name: 'Replacement Parts',
    slug: 'printit-demo-parts',
    reuse: ['replacement-parts', 'spare-parts'],
  },
};

// Keep the English family name for the existing image ownership marker.
const families = [
  [
    'phone-stand',
    'Phone Stand',
    'حامل هاتف',
    'desk',
    18000,
    55,
    5,
    (size) => `عرض قاعدة الإسناد ${size} مم`,
    [
      [
        'عمودي',
        'يثبت الهاتف بوضع عمودي لتسهيل إجراء المكالمات ومتابعة الإشعارات.',
      ],
      [
        'بفتحة للشحن',
        'يترك فتحة أسفل الهاتف لتمرير سلك الشحن أثناء الاستخدام.',
      ],
      [
        'أفقي',
        'يسند الهاتف بالعرض لمشاهدة مقطع أو متابعة وصفة على طاولة المطبخ.',
      ],
      [
        'بزاوية منخفضة',
        'يسند الهاتف بزاوية مائلة قليلا لتسهيل لمس الشاشة على المكتب.',
      ],
    ],
  ],
  [
    'cable-organizer',
    'Cable Organizer',
    'منظم كابلات',
    'desk',
    9500,
    3,
    1,
    (size) => `عدد القنوات ${size}، والعرض التصميمي ${size * 10} مم`,
    [
      ['لحافة المكتب', 'يرتب كابلات الشحن على امتداد حافة سطح العمل.'],
      ['بقاعدة مسطحة', 'يجمع الكابلات المتفرقة في صف واحد على الرف.'],
      ['بفتحات للملصقات', 'يتيح وضع ملصقات ورقية لتمييز الكابلات المتشابهة.'],
      [
        'بقنوات متباعدة',
        'يفصل الكابلات المجدولة السميكة عند استخدام شاحن مشترك.',
      ],
    ],
  ],
  [
    'cabinet-handle',
    'Cabinet Handle',
    'مقبض خزانة',
    'parts',
    14500,
    64,
    16,
    (size) => `المسافة بين البرغيين ${size} مم`,
    [
      [
        'بحواف مستديرة',
        'يوفر قبضة مريحة لفتح درج الخزانة بفضل حوافه المستديرة.',
      ],
      ['مقوس', 'يترك التقوس مساحة إضافية للأصابع عند سحب الباب.'],
      ['قليل البروز', 'يناسب باب خزانة في مكان ضيق بفضل بروزه البسيط.'],
      [
        'بسطح محزز',
        'تساعد الحزوز على إمساك المقبض عند فتح الأبواب كثيرة الاستخدام.',
      ],
    ],
  ],
  [
    'pen-holder',
    'Pen Holder',
    'حامل أقلام',
    'desk',
    16500,
    65,
    10,
    (size) => `الارتفاع ${size} مم`,
    [
      ['بحجرة واحدة', 'يجمع أقلام الرصاص وأقلام التلوين في حجرة مفتوحة.'],
      ['بحجرات منفصلة', 'يفصل أقلام التخطيط الرفيعة عن أقلام التلوين العريضة.'],
      ['بحافة مائلة', 'تكشف الحافة المائلة الأقلام القصيرة لتسهيل التقاطها.'],
      [
        'بقاعدة عريضة',
        'تساعد القاعدة العريضة على تثبيت الأقلام الطويلة وفراشي الرسم.',
      ],
    ],
  ],
  [
    'geometric-planter',
    'Geometric Planter',
    'غطاء أصيص',
    'home',
    23000,
    70,
    10,
    (size) => `عرض الفتحة ${size} مم`,
    [
      [
        'بأوجه هندسية',
        'يغطي أصيص المشتل الصغير بغلاف ذي أوجه هندسية للعرض داخل المنزل.',
      ],
      [
        'سداسي',
        'يناسب ترتيب الأصص الصغيرة المتشابهة بجانب بعضها على حافة النافذة.',
      ],
      ['بقاعدة ضيقة', 'توفر قاعدته الضيقة مساحة إضافية على الرف المزدحم.'],
      [
        'بشكل وعاء ضحل',
        'يحيط بأصيص صغير للنباتات العصارية مع إبقاء النبتة ظاهرة.',
      ],
    ],
  ],
  [
    'desk-organizer',
    'Desk Organizer',
    'منظم مكتب',
    'desk',
    29000,
    110,
    20,
    (size) => `عرض الصينية ${size} مم`,
    [
      ['بصينية مفتوحة', 'يجمع المفاتيح ولوازم المكتب الصغيرة في مكان واحد.'],
      ['بحجرتين', 'يفصل مشابك الورق عن الكابلات الاحتياطية والمحولات.'],
      ['بفتحة للبطاقات', 'يبقي بطاقات الملاحظات ظاهرة إلى جانب صينية ضحلة.'],
      ['بحجرة طويلة', 'يخصص حجرة للأقلام والمسطرة القصيرة.'],
    ],
  ],
  [
    'adjustable-stand',
    'Adjustable Device Stand',
    'حامل أجهزة قابل للتعديل',
    'desk',
    36000,
    90,
    10,
    (size) => `عرض مسند الجهاز ${size} مم`,
    [
      ['للقراءة', 'يتيح ضبط زاوية جهاز صغير لتسهيل القراءة.'],
      ['لسطح العمل', 'يرفع شاشة عرض الوصفة عن سطح العمل في المطبخ.'],
      [
        'بمساحة لكابل الشحن',
        'يترك مساحة عند الحافة السفلية لتوصيل كابل الشحن.',
      ],
      ['بأرجل ممتدة', 'توسع الأرجل الممتدة قاعدة الحامل لإسناد جهاز أعرض.'],
    ],
  ],
  [
    'spur-gear',
    'Spur Gear',
    'ترس مستقيم الأسنان',
    'parts',
    12000,
    18,
    2,
    (size) => `عدد الأسنان ${size}، وقطر دائرة القسمة ${size} مم`,
    [
      ['بثقب دائري', 'يناسب آلية تعليمية خفيفة الحمل، ومعامل أسنانه 1 مم.'],
      [
        'بمحور بارز',
        'يسهل المحور البارز إمساك الترس عند تركيبه في نموذج أولي، ومعامل أسنانه 1 مم.',
      ],
      [
        'بثقب ذي جانب مسطح',
        'يساعد الجانب المسطح على تثبيت الترس على عمود مطابق في نموذج عرض، ومعامل أسنانه 1 مم.',
      ],
      [
        'بسماكة صغيرة',
        'يناسب تركيبات العرض الصغيرة ذات الحمل الخفيف، ومعامل أسنانه 1 مم.',
      ],
    ],
  ],
  [
    'wall-hook',
    'Wall Hook',
    'خطاف جداري',
    'home',
    10500,
    25,
    5,
    (size) => `البروز عن الجدار ${size} مم`,
    [
      ['مفرد', 'يعلق حلقة مفاتيح خفيفة قرب مدخل المنزل.'],
      [
        'بطرف مرتفع',
        'يساعد الطرف المرتفع على إبقاء حلقة تعليق صغيرة في مكانها.',
      ],
      ['بطرف مستدير', 'يناسب تعليق الحلقات القماشية الخفيفة.'],
      ['بقاعدة عريضة', 'توفر قاعدته العريضة مساحة تثبيت على لوح عرض مسطح.'],
    ],
  ],
  [
    'spiral-lamp-shade',
    'Spiral Lamp Shade',
    'غطاء مصباح حلزوني',
    'home',
    41000,
    100,
    15,
    (size) => `قطر الغطاء ${size} مم`,
    [
      ['بلفائف مفتوحة', 'يظهر مصدر ضوء LED منخفض الحرارة ضمن إضاءة للزينة.'],
      ['بضلوع رفيعة', 'تعطي الضلوع المتقاربة غطاء إضاءة LED شكلا ناعما.'],
      [
        'بأخاديد عريضة',
        'تبرز الأخاديد العريضة النمط الحلزوني عند عرض إضاءة LED.',
      ],
      ['قليل الارتفاع', 'يناسب عرضه مع إضاءة LED صغيرة في مساحة محدودة.'],
    ],
  ],
];

function combination({ material, color }) {
  return [material, color].map((value) => value.trim().toLowerCase()).join('/');
}

export { combination };

export function catalog(count) {
  return Array.from({ length: count }, (_, index) => {
    const [
      family,
      imageName,
      name,
      group,
      basePrice,
      size,
      step,
      measure,
      styles,
    ] = families[index % families.length];
    const variation = Math.floor(index / families.length);
    const [style, use] = styles[variation % styles.length];
    const measured = measure(
      size + Math.floor(variation / styles.length) * step,
    );
    const key = `PI-DEMO-${family.toUpperCase()}-${String(variation + 1).padStart(2, '0')}`;
    const marker = `[Print It catalog demo v1: ${key}]`;
    const title = `${name} ${style} · ${measured} [${key}]`;
    const variants = [
      ['PETG', 'Charcoal'],
      ['PETG', 'Light Gray'],
    ];
    if (variation % 2 === 0) variants.push(['PETG', 'Deep Blue']);

    return {
      key,
      marker,
      family,
      title,
      description: `${use} نموذج مطبوع بتقنية الطباعة ثلاثية الأبعاد للعرض. ${measured}. الصورة توضيحية لهذا النوع من المنتجات.\n\n${marker}`,
      altText: `${imageName} demo illustration [${key}]`,
      category: categories[group],
      variants: variants.map(([material, color], option) => ({
        sku: `${key}-${material}-${color.replaceAll(' ', '-').toUpperCase()}`,
        material,
        color,
        price: `${basePrice + variation * 750 + option * 1000}.00`,
        unitCost: `${Math.round(basePrice * 0.55) + variation * 400 + option * 500}.00`,
        stockQuantity: 6 + ((index + option * 3) % 17),
        fulfillmentMode: 'IN_STOCK',
        isActive: true,
      })),
    };
  });
}

export async function loadAssets(products) {
  const manifest = JSON.parse(
    await readFile(
      new URL('./catalog-images-manifest.json', import.meta.url),
      'utf8',
    ),
  );
  const assets = new Map();
  for (const family of new Set(products.map((product) => product.family))) {
    const filename = `${family}.webp`;
    const matches = manifest.images.filter(
      (entry) => entry.image === filename && entry.demo_only === true,
    );
    if (matches.length !== 1)
      throw new Error(`Expected one demo asset for ${family}`);
    const bytes = await readFile(
      new URL(`./catalog-assets/${filename}`, import.meta.url),
    );
    if (
      bytes.length !== matches[0].size_bytes ||
      bytes.length > 10 * 1024 * 1024
    ) {
      throw new Error(`Unexpected asset size for ${filename}`);
    }
    const decoder = sharp(bytes, {
      failOn: 'warning',
      limitInputPixels: 40_000_000,
    });
    if ((await decoder.metadata()).format !== 'webp')
      throw new Error(`Expected WebP for ${filename}`);
    await decoder.stats();
    assets.set(family, { filename, bytes });
  }
  return assets;
}

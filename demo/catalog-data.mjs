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

// Each family has four use cases and five dimensional options for each case.
const families = [
  [
    'phone-stand',
    'Phone Stand',
    'desk',
    18000,
    '55 mm cradle width',
    5,
    [
      ['Portrait', 'Keeps a phone upright for calls and notifications.'],
      ['Charging', 'Leaves a slot under the cradle for a charging plug.'],
      ['Landscape', 'Supports sideways viewing on a kitchen counter.'],
      ['Low Angle', 'Holds the screen at a shallow angle for tapping.'],
    ],
  ],
  [
    'cable-organizer',
    'Cable Organizer',
    'desk',
    9500,
    '3 cable channels',
    1,
    [
      ['Desk Edge', 'Routes charging leads along a worktop edge.'],
      ['Flat Base', 'Keeps loose cables aligned on a shelf.'],
      ['Label Slot', 'Makes similar leads easy to identify with paper labels.'],
      ['Wide Spacing', 'Separates thicker braided leads at a shared charger.'],
    ],
  ],
  [
    'cabinet-handle',
    'Cabinet Handle',
    'parts',
    14500,
    '64 mm screw spacing',
    16,
    [
      ['Rounded', 'Soft edges provide a comfortable grip on a drawer.'],
      ['Arch', 'The raised bow leaves extra room for fingers.'],
      [
        'Low Profile',
        'The shallow pull suits a cabinet with limited clearance.',
      ],
      ['Ribbed', 'A textured grip helps on frequently opened doors.'],
    ],
  ],
  [
    'pen-holder',
    'Pen Holder',
    'desk',
    16500,
    '65 mm body height',
    10,
    [
      ['Single Cup', 'Groups pencils and markers in one open compartment.'],
      ['Divided', 'Keeps fine liners apart from thicker markers.'],
      ['Sloped Rim', 'Exposes short pencils for easier retrieval.'],
      ['Broad Base', 'Adds stability for taller pens and brushes.'],
    ],
  ],
  [
    'geometric-planter',
    'Geometric Planter',
    'home',
    23000,
    '70 mm opening',
    10,
    [
      ['Faceted', 'Displays a small nursery pot inside an angled sleeve.'],
      ['Hexagonal', 'Fits neatly beside matching pots on a windowsill.'],
      ['Tapered', 'A narrow base leaves space on a crowded shelf.'],
      ['Low Bowl', 'A shallow silhouette frames a small succulent pot.'],
    ],
  ],
  [
    'desk-organizer',
    'Desk Organizer',
    'desk',
    29000,
    '110 mm tray width',
    20,
    [
      ['Everyday Tray', 'Collects keys and small desk accessories.'],
      ['Two Bay', 'Separates clips from spare leads and adapters.'],
      ['Card Slot', 'Keeps reference cards visible beside a shallow tray.'],
      ['Long Pocket', 'Provides a separate recess for pens and a short ruler.'],
    ],
  ],
  [
    'adjustable-stand',
    'Adjustable Device Stand',
    'desk',
    36000,
    '90 mm support width',
    10,
    [
      ['Reading', 'Offers several positions for viewing a small device.'],
      ['Worktop', 'Raises a recipe screen above a work surface.'],
      ['Cable Access', 'Leaves space along the bottom edge for a plug.'],
      ['Extended Feet', 'Spreads the footprint for a wider device.'],
    ],
  ],
  [
    'spur-gear',
    'Spur Gear',
    'parts',
    12000,
    '18 teeth',
    2,
    [
      ['Plain Bore', 'A module-1 gear for a low-load classroom mechanism.'],
      [
        'Hubbed',
        'An extended hub makes the gear easier to handle in a prototype.',
      ],
      [
        'Flat Bore',
        'A flat in the bore locates the gear on a matching demo shaft.',
      ],
      [
        'Thin Face',
        'A slim gear fits a compact low-load demonstration assembly.',
      ],
    ],
  ],
  [
    'wall-hook',
    'Wall Hook',
    'home',
    10500,
    '25 mm projection',
    5,
    [
      ['Single Peg', 'Holds a lightweight key ring near an entryway.'],
      ['Deep Lip', 'A raised end retains a small hanging loop.'],
      ['Rounded Tip', 'The curved tip suits lightweight fabric loops.'],
      ['Wide Base', 'A broad mounting face suits a flat display panel.'],
    ],
  ],
  [
    'spiral-lamp-shade',
    'Spiral Lamp Shade',
    'home',
    41000,
    '100 mm shade diameter',
    15,
    [
      ['Open Twist', 'An open spiral displays a low-heat LED accent light.'],
      ['Fine Ribs', 'Closely spaced ribs soften the shape of an LED display.'],
      ['Wide Flutes', 'Broad flutes make the spiral pattern easy to see.'],
      ['Short Profile', 'A shallow shade suits a compact LED demonstration.'],
    ],
  ],
];

function combination({ material, color }) {
  return [material, color].map((value) => value.trim().toLowerCase()).join('/');
}

export { combination };

export function catalog(count) {
  return Array.from({ length: count }, (_, index) => {
    const [family, name, group, basePrice, dimension, step, styles] =
      families[index % families.length];
    const variation = Math.floor(index / families.length);
    const [style, use] = styles[variation % styles.length];
    const [size, ...units] = dimension.split(' ');
    const measured = [
      Number(size) + Math.floor(variation / styles.length) * step,
      ...units,
    ].join(' ');
    const key = `PI-DEMO-${family.toUpperCase()}-${String(variation + 1).padStart(2, '0')}`;
    const title = `${style} ${name} · ${measured} [${key}]`;
    const variants = [
      ['PETG', 'Charcoal'],
      ['PETG', 'Light Gray'],
    ];
    if (variation % 2 === 0) variants.push(['PETG', 'Deep Blue']);

    return {
      key,
      marker: `[Print It catalog demo v1: ${key}]`,
      family,
      title,
      description: `${use} This 3D-printed demo model has ${measured}. Image illustrates the product family.\n\n[Print It catalog demo v1: ${key}]`,
      altText: `${name} demo illustration [${key}]`,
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

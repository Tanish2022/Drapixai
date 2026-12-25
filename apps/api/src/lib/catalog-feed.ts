import catalog, { type GarmentFamily } from './product-catalog';

const { model } = catalog;

export type CatalogSyncInputItem = {
  productId?: string;
  parentProductId?: string;
  isVariant?: boolean;
  productName?: string;
  category?: string;
  garmentType?: string;
  imageUrl?: string;
};

export type NormalizedCatalogItem = {
  productId: string;
  parentProductId?: string;
  isVariant: boolean;
  productName?: string;
  category?: string;
  garmentType?: string;
  imageUrl?: string;
};

export type CatalogCategoryMatch = {
  key: string;
  label: string;
  family?: GarmentFamily;
  supportLevel: 'catalog_only' | 'launch_ready' | 'beta' | 'future_lower_beta' | 'unsupported';
};

const normalizeText = (value: unknown) => String(value || '').trim().toLowerCase();

const normalizeHaystack = (value: unknown) =>
  normalizeText(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Keep recognition synonyms here. Eligibility and visible names come from the same
// groups as the merchant's product picker.
const aliases: Record<string, string[]> = {
  jeans: ['jean', 'jeans', 'denim jeans', 'denim pants'],
  pants: ['pant', 'pants', 'chinos', 'slacks'],
  trousers: ['trousers', 'trouser', 'formal trousers', 'dress pants'],
  shorts: ['shorts', 'denim shorts'],
  skirt: ['skirt', 'mini skirt', 'pencil skirt'],
  leggings: ['legging', 'leggings', 'tights', 'yoga pants'],
  joggers: ['jogger', 'joggers', 'sweatpants', 'track pants'],
  shirt: ['oxford shirt', 'button down', 'button up', 'shirt', 'flannel'],
  tshirt: ['t shirt', 'tshirt', 'tee shirt', 'graphic tee', 'tee'],
  polo: ['polo shirt', 'polo'],
  blouse: ['blouse'],
  top: ['crop top', 'sleeveless top', 'tank top', 'camisole', 'cami', 'tank', 'top', 'tops'],
  short_kurti: ['short kurti', 'kurti top', 'kurti'],
  hoodie: ['zip hoodie', 'hooded sweatshirt', 'hoodie'],
  sweatshirt: ['crewneck sweatshirt', 'sweat shirt', 'sweatshirt', 'sweater'],
  dress: ['dress', 'dresses'],
  jumpsuit: ['jumpsuit', 'jump suit'],
  one_piece: ['one piece', 'onepiece'],
  multi_wrap: ['multi wrap', 'multiwrap', 'multi wrapped', 'multiwrapped'],
  draped: ['drape', 'draped', 'draping'],
  outerwear: ['blazer', 'jacket', 'coat', 'cardigan', 'outerwear', 'overshirt', 'vest'],
  long_kurta: ['anarkali', 'kurta dress', 'long kurta'],
  sari: ['sari', 'saree', 'saris', 'sarees'],
  complex_layers: ['complex layers', 'complex layered', 'multilayer', 'multilayered', 'complex layered outfits', 'multi layer', 'multi layered', 'layered outfit'],
};

function rules(group: Record<string, string>, supportLevel: CatalogCategoryMatch['supportLevel'], family?: GarmentFamily) {
  return Object.entries(group).map(([key, label]) => ({
    key, label, supportLevel, family, aliases: [key, ...(aliases[key] || []), label].map(normalizeHaystack),
  }));
}

const exclusions = rules(model.excluded, 'unsupported');
const inventory = [
  ...rules(model.bottoms.categories, 'future_lower_beta', 'lower'),
  ...rules(model.dresses.categories, 'catalog_only', 'one-piece'),
  ...rules(model.tops.ready, 'launch_ready', 'upper'),
  ...rules(model.tops.beta, 'beta', 'upper'),
];
const unsupported: CatalogCategoryMatch = { key: 'unsupported', label: 'Unsupported', supportLevel: 'unsupported' };

export function catalogFamily(value: unknown): GarmentFamily | undefined {
  if (typeof value !== 'string') return;
  const name = normalizeHaystack(value);
  if (['upper', 'upper body', 'top', 'tops'].includes(name)) return 'upper';
  if (['lower', 'lower body', 'bottom', 'bottoms'].includes(name)) return 'lower';
  if (['one piece', 'one pieces', 'full body'].includes(name)) return 'one-piece';
}

function matches(text: string, alias: string) {
  return text.includes(' ' + alias + ' ') || text.includes(' ' + alias + 's ');
}

export function excludedGarment(...hints: unknown[]) {
  const texts = hints.map(hint => ' ' + normalizeHaystack(hint) + ' ');
  return exclusions.find(rule => texts.some(text => rule.aliases.some(alias => matches(text, alias))));
}

function identify(value: unknown): CatalogCategoryMatch | undefined {
  const words = ' ' + normalizeHaystack(value).replace(/\bdress shirts?\b/g, 'shirt') + ' ';
  if (/\b(?:gowns?|rompers?|lehengas?|scarves|scarf|shirt dress(?:es)?)\b/.test(words)) return unsupported;
  // A one-piece name must not fall through to a longer top alias.
  const onePiece = inventory.find(rule => rule.family === 'one-piece' &&
    rule.aliases.some(alias => matches(words.replace(/\bdress pants\b/g, 'pants'), alias)));
  if (onePiece) return onePiece;
  let best: CatalogCategoryMatch | undefined;
  let longest = 0;
  for (const rule of inventory) {
    for (const alias of rule.aliases) {
      if (alias.length > longest && matches(words, alias)) {
        best = rule;
        longest = alias.length;
      }
    }
  }
  return best;
}

// Catalog acceptance is separate from worker permission. An explicit family
// must agree with the product type. Exclusions win even over a valid label.
export function detectCatalogCategory(item: CatalogSyncInputItem): CatalogCategoryMatch | null {
  const excluded = excludedGarment(item.garmentType, item.category, item.productName, item.productId);
  if (excluded) return excluded;
  const family = catalogFamily(item.garmentType);
  if (normalizeText(item.garmentType) && !family) return unsupported;
  const category = identify(item.category);
  const name = identify(item.productName);
  if (category === unsupported || name === unsupported || (category && name && category.family !== name.family)) return unsupported;
  const match = category || name;
  if (match) return family && match.family !== family ? unsupported : match;
  if (family === 'lower' && (!normalizeText(item.category) || normalizeText(item.category) === 'bottoms')) {
    return { key: 'lower', label: 'Bottoms', family, supportLevel: 'catalog_only' };
  }
  if (family === 'one-piece' && !normalizeText(item.category)) return identify('one piece')!;
  if (family === 'upper' && !/\b(?:shoes?|sandals?|bags?|belts?|socks?|heels?|pants?|jeans?|leggings?)\b/.test(normalizeHaystack([item.category, item.productName].join(' ')))) {
    return { key: 'generic_top', label: 'Upper-Body Garment', supportLevel: 'launch_ready', family };
  }
  return null;
}

// A declared subtype is authoritative for inventory. Also inspect the original
// filename and asset label so a supported dropdown cannot hide a draped item.
export function uploadRule(family: GarmentFamily, category: string, name: string, filename: string, id = '', profile = '') {
  if (excludedGarment(category, name, filename, id, profile)) return null;
  const rule = detectCatalogCategory({ garmentType: family, category: category || profile, productName: name || filename });
  if (!rule?.family || rule.family !== family || rule.key === 'lower') return null;
  if (family !== 'upper' && category && identify(category)?.family !== family) return null;
  const fileRule = identify(filename);
  if (fileRule && fileRule.family !== family) return null;
  return rule;
}

const splitCsvLine = (line: string) =>
  line
    .split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/)
    .map((cell) => cell.trim().replace(/^"|"$/g, ''));

const getRecordValue = (row: Record<string, string>, keys: string[]) => {
  for (const key of keys) {
    const value = row[key];
    if (value) return value;
  }
  return '';
};

const decodeXmlText = (value: string) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

const readXmlField = (node: string, names: string[]) => {
  for (const name of names) {
    const regex = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
    const match = node.match(regex);
    if (match?.[1]) {
      return decodeXmlText(match[1].trim());
    }
  }
  return '';
};

const parseCsvFeed = (feedText: string): CatalogSyncInputItem[] => {
  const lines = feedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const headers = splitCsvLine(lines[0]).map((header) => header.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    const row = headers.reduce<Record<string, string>>((acc, header, index) => {
      acc[header] = values[index] || '';
      return acc;
    }, {});

    return {
      productId: getRecordValue(row, ['productid', 'product_id', 'sku', 'id']),
      productName: getRecordValue(row, ['productname', 'product_name', 'title', 'name']),
      category: getRecordValue(row, ['category', 'producttype', 'product_type', 'type']),
      garmentType: getRecordValue(row, ['garmenttype', 'garment_type']),
      imageUrl: getRecordValue(row, ['imageurl', 'image_url', 'image', 'image_link']),
    };
  });
};

const parseJsonFeed = (feedText: string): CatalogSyncInputItem[] => {
  const parsed = JSON.parse(feedText);
  const source = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.products)
      ? parsed.products
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];

  return source.map((item: Record<string, unknown>) => ({
    productId: String(item.productId || item.product_id || item.sku || item.id || ''),
    productName: String(item.productName || item.product_name || item.title || item.name || ''),
    category: String(item.category || item.productType || item.product_type || item.type || ''),
    garmentType: String(item.garmentType || item.garment_type || ''),
    imageUrl: String(item.imageUrl || item.image_url || item.image || item.image_link || ''),
  }));
};

const parseXmlFeed = (feedText: string): CatalogSyncInputItem[] => {
  const productNodes = [
    ...Array.from(feedText.matchAll(/<product\b[\s\S]*?<\/product>/gi)).map((match) => match[0]),
    ...Array.from(feedText.matchAll(/<item\b[\s\S]*?<\/item>/gi)).map((match) => match[0]),
    ...Array.from(feedText.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)).map((match) => match[0]),
  ];

  return productNodes.map((node) => ({
    productId: readXmlField(node, ['productId', 'product_id', 'sku', 'id', 'g:id']),
    productName: readXmlField(node, ['productName', 'product_name', 'title', 'name', 'g:title']),
    category: readXmlField(node, ['category', 'productType', 'product_type', 'type', 'g:google_product_category']),
    garmentType: readXmlField(node, ['garmentType', 'garment_type']),
    imageUrl: readXmlField(node, ['imageUrl', 'image_url', 'image', 'image_link', 'g:image_link']),
  }));
};

export const normalizeCatalogItem = (item: CatalogSyncInputItem): NormalizedCatalogItem | null => {
  const productId = String(item.productId || '').trim();
  if (!productId) {
    return null;
  }

  const detectedCategory = detectCatalogCategory(item);

  return {
    productId,
    parentProductId: String(item.parentProductId || '').trim() || undefined,
    isVariant: Boolean(item.isVariant),
    productName: String(item.productName || '').trim() || undefined,
    category: detectedCategory?.family ? detectedCategory.label : String(item.category || '').trim() || undefined,
    garmentType: detectedCategory?.family || String(item.garmentType || '').trim() || undefined,
    imageUrl: String(item.imageUrl || '').trim() || undefined,
  };
};

export const isSupportedUpperBodyItem = (item: CatalogSyncInputItem) => {
  const detectedCategory = detectCatalogCategory(item);
  return detectedCategory?.family === 'upper';
};

export const parseCatalogFeed = (feedText: string, contentType = '', sourceHint = ''): CatalogSyncInputItem[] => {
  const normalizedType = contentType.toLowerCase();
  const normalizedHint = sourceHint.toLowerCase();
  const trimmed = feedText.trim();

  if (normalizedHint.includes('json') || normalizedType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonFeed(feedText);
  }

  if (normalizedHint.includes('xml') || normalizedType.includes('xml') || trimmed.startsWith('<')) {
    return parseXmlFeed(feedText);
  }

  return parseCsvFeed(feedText);
};

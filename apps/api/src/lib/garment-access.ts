import catalog, { bottomsBeta } from './product-catalog';
import { catalogFamily } from './catalog-feed';

// Keep the public stock worker separate from operator qualification.
// A catalog import, beta preparation flag or private pin never grants publication.
export function storefrontFamily(value: unknown = 'upper') {
  const family = catalogFamily(value);
  return family && family === catalog.model.storefront ? family : null;
}

// A deployment may restrict the catalog further. Neither a public label nor
// a permissive environment variable can grant access by itself.
const configured = process.env.DRAPIXAI_LOWER_BODY_ALLOWED_CATEGORIES;
const allowed = configured?.split(',').map(key => key.trim().toLowerCase());
export const LOWER_BODY_ALLOWED_CATEGORIES = new Set(
  Object.keys(catalog.model.bottoms.categories).filter(key => !allowed || allowed.includes(key))
);
export const ENABLE_LOWER_BODY = bottomsBeta && LOWER_BODY_ALLOWED_CATEGORIES.size > 0
  && process.env.DRAPIXAI_ENABLE_LOWER_BODY === '1';

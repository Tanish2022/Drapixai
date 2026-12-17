import catalog, { bottomsBeta } from './product-catalog';

// A deployment may restrict the catalog further. Neither a public label nor
// a permissive environment variable can grant access by itself.
const configured = process.env.DRAPIXAI_LOWER_BODY_ALLOWED_CATEGORIES;
const allowed = configured?.split(',').map(key => key.trim().toLowerCase());
export const LOWER_BODY_ALLOWED_CATEGORIES = new Set(
  Object.keys(catalog.model.bottoms.categories).filter(key => !allowed || allowed.includes(key))
);
export const ENABLE_LOWER_BODY = bottomsBeta && LOWER_BODY_ALLOWED_CATEGORIES.size > 0
  && process.env.DRAPIXAI_ENABLE_LOWER_BODY === '1';

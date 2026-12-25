# DrapixAI Garment API (Brand Integration)

## 1. Upload Garment

The signed-in merchant workspace calls `POST /sdk/garments` via the dashboard proxy. Keep credentials on the server. Uploads are unavailable when preparation is paused.

Send a single JPEG, PNG or WebP up to 10 MiB as `cloth_image`. Use one complete garment on a plain background, without a model or mannequin. Send `garment_type` (defaults to `upper`) and a matching `category`. Use `garment_id` for a specific photo, and `product_name` for its display name. For a bulk upload, group photos of the same type and use `POST /sdk/garments/bulk`.

| Choose | Catalog value | Product types |
| --- | --- | --- |
| Tops | `upper` | Shirt, T-shirt, polo, blouse, top, short kurti, hoodie, sweatshirt |
| Bottoms | `lower` | Jeans, pants, trousers, shorts, skirt, leggings, joggers |
| Full Body / One-Pieces | `one-piece` | Dress, jumpsuit, one-piece |

Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).

A catalog entry alone cannot start a try-on. Only approved tops and individually approved private-beta bottoms can be prepared for previews. One-piece previews are still in development. If a photo is saved as catalog only, upload it again when preparation opens. These uploads return `status: "catalog_only"` and `cacheKey: null`. Pending photos still require review.

Common validation errors:
- `MODEL_WORN_GARMENT`
- `GARMENT_TOO_LONG`
- `GARMENT_CATEGORY_UNSUPPORTED`
- `LOWER_BODY_NOT_ENABLED`
- `LOW_RESOLUTION`
- `IMAGE_BLURRY`
- `SUBJECT_TOO_SMALL`
- `NO_BACKGROUND_REMOVAL`

## 2. Get Garment Info
**GET** `/sdk/garments/:garmentId`

Response:
```json
{
  "garmentId": "black-oxford-shirt-a1b2c3",
  "displayName": "Black Oxford Shirt",
  "cacheKey": "brand:sku:hash",
  "status": "ready",
  "matchStatus": "suggested",
  "suggestedProductId": "sku-123",
  "confirmedProductId": null,
  "updatedAt": "2026-03-16T00:00:00.000Z"
}
```

## 3. List Garments
**GET** `/sdk/garments`

Response:
```json
{
  "items": [
    {
      "garmentId": "black-oxford-shirt-a1b2c3",
      "displayName": "Black Oxford Shirt",
      "cacheKey": "...",
      "status": "ready",
      "matchStatus": "confirmed",
      "suggestedProductId": "sku-123",
      "confirmedProductId": "sku-123",
      "updatedAt": "..."
    }
  ]
}
```

## 4. Catalog Discovery
**POST** `/sdk/catalog/sync`

Body:
```json
{
  "items": [
    { "productId": "sku-123", "productName": "Black Oxford Shirt", "category": "Shirts", "garmentType": "upper" },
    { "productId": "sku-jeans-1", "productName": "Blue Straight Jeans", "category": "Jeans", "garmentType": "lower" },
    { "productId": "sku-dress-1", "productName": "Blue Dress", "category": "Dress", "garmentType": "one-piece" }
  ]
}
```

Check `items` for saved products and `skipped` for excluded or mismatched rows. In a CSV use the columns `productId,productName,category,garmentType`.

**GET** `/sdk/catalog`

Returns discovered products available for matching.

## 5. Match Confirmation
**POST** `/sdk/matches/:garmentId/confirm`

Body:
```json
{ "productId": "sku-123" }
```

Enter the product name and store ID or SKU, choose the garment and product types, then upload one photo. Keep the page open for up to a minute. When the photo is approved, Onboarding matches it to that SKU automatically. If it takes longer, refresh progress and check the match. Confirm other prepared photos manually. Only select a product in the same garment family. A mismatch returns `GARMENT_PRODUCT_TYPE_MISMATCH`. Matching alone never publishes the item.

**DELETE** `/sdk/matches/:garmentId/confirm`

Clears a confirmed pairing and lets DrapixAI fall back to suggestion state.

## 6. Garment Image Preview
**GET** `/sdk/garments/:garmentId/image`

Returns PNG image if cached.

## 7. Regenerate Garment Caches

When RunPod is back online, rebuild all onboarding caches after a model, preprocessing, or resolution change:

```bash
npm --prefix apps/api run garments:regenerate-cache
```

Useful options:

```bash
npm --prefix apps/api run garments:regenerate-cache -- --dry-run
npm --prefix apps/api run garments:regenerate-cache -- --user-id=123
```

The command calls the AI preprocess endpoint for each stored original garment, writes a JSON report under `runtime/cache-regeneration`, marks successful products as `ready`, and marks failures as `pending` with a `CACHE_REGEN_FAILED` reason so admins can review or re-upload those assets.

## Try-On Usage
**POST** `/sdk/tryon`

Form fields:
- `person_image`
- `productId` (must point to a confirmed product mapping)
- `quality=standard` (optional; standard is the only production try-on mode)
- `garment_type=upper`
- `garment_type=lower` only when lower-body V1 beta is enabled and the confirmed product/garment mapping is lower-body

Response:
- body: PNG image bytes
- `x-drapixai-tryon-result-id`
- `x-drapixai-engine`
- `x-drapixai-quality-score`
- `x-drapixai-candidate-count`
- `x-drapixai-processing-ms`
- `x-drapixai-latency-ms`
- `x-drapixai-latency-target-ms`
- `x-drapixai-timing-json`
- `x-drapixai-quality-json`
- `x-drapixai-quality-profile`
- `x-drapixai-warnings`

The API stores review metadata for admin quality review:
- person input image
- garment input or cached garment preview
- result image
- quality score
- AI processing time
- full API latency
- warnings

If garment is not ready:
- returns `GARMENT_NOT_READY`
If the storefront product is not confirmed yet:
- returns `GARMENT_MAPPING_NOT_CONFIRMED`

Production latency target:
- warm standard try-on should aim for 10-12 seconds end-to-end
- `x-drapixai-latency-ms` is the API-visible customer wait
- `x-drapixai-processing-ms` is the AI worker/model time
- results above the configured target include a latency warning for admin review

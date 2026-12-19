import catalog from '../lib/product-catalog';

const errorSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'request_id'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        request_id: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
};

const openApiV1 = {
  openapi: '3.1.0',
  info: {
    title: 'DrapixAI REST API',
    version: '1.0.0',
    description: 'Versioned server API for DrapixAI Standard virtual try-on. Live and sandbox credentials are accepted only by their matching isolated deployment. SDK and REST requests share the account quota.',
    'x-drapixai-usage-billing': {
      counted: 'The first valid delivery confirmation of an approved try-on consumes one unit. Receiving HTTP 200 alone does not settle usage.',
      notCounted: [
        'HTTP 422 quality-gate rejection',
        'validation, authentication, rate-limit, or generation failure',
        'idempotent replay of an already-counted result',
        'token, usage, webhook, and OpenAPI operations',
      ],
      overage: `No automatic overages. The separate postpaid REST plan bills INR ${catalog.apiMetered.unitAmountMinor / 100} per confirmed delivery on the first of each month in Asia/Kolkata.`,
    },
  },
  servers: [
    { url: 'https://api.drapixai.com/v1', description: 'Live' },
    { url: 'https://sandbox-api.drapixai.com/v1', description: 'Sandbox' },
  ],
  security: [{ bearerAuth: [] }],
  paths: {
    '/tokens': {
      post: {
        summary: 'Exchange a server key for a 15-minute scoped access token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['scopes'],
                properties: {
                  scopes: { type: 'array', items: { enum: ['api:tryon', 'api:usage', 'api:webhooks'] } },
                  product_ids: { type: 'array', maxItems: 50, items: { type: 'string', maxLength: 160 } },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Scoped access token' },
          '401': { description: 'Invalid server key', content: { 'application/json': { schema: errorSchema } } },
        },
      },
    },
    '/queue': {
      post: {
        summary: 'Join, refresh or cancel a private staging queue entry',
        description: 'Requires api:tryon. Poll every 3 seconds using the same product and nonce. No photo is needed. A ready response is advisory.',
        requestBody: { required: true, content: { 'application/json': { schema: {
          type:'object',required:['productId','queueNonce'],properties:{
            productId:{type:'string',minLength:1,maxLength:160},
            queueNonce:{type:'string',pattern:'^[a-f0-9]{64}$'},
            cancel:{type:'boolean',default:false},
          },
        } } } },
        responses: {
          '200': {description:'Current queue place',content:{'application/json':{schema:{
            type:'object',required:['position','ready','estimateSeconds'],properties:{
              position:{type:'integer',minimum:1},ready:{type:'boolean'},estimateSeconds:{type:'integer',minimum:0},
            },
          }}}},
          '204': {description:'Cancellation acknowledged. Repeating a cancellation is safe.'},
          '403': {description:'Credential or product unavailable'},
          '404': {description:'Queue disabled'},
          '410': {description:'Ticket already used or cancelled'},
          '429': {description:'Queue or request limit reached'},
          '503': {description:'Admission unavailable'},
        },
      },
    },
    '/tryons': {
      post: {
        summary: 'Generate one Standard virtual try-on',
        parameters: [
          { in: 'header', name: 'X-DrapixAI-Eligibility', required: true, description: 'Only after an adult declares eligibility and permission for this adult photo. Minor access is closed.', schema: { type: 'string', enum: ['adult'] } },
          { in: 'header', name: 'Idempotency-Key', required: true, schema: { type: 'string', minLength: 16, maxLength: 128 } },
          { in: 'header', name: 'X-Request-Id', required: false, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['person_image', 'productId', 'shopper_consent', 'privacy_policy_version'],
                properties: {
                  person_image: { type: 'string', format: 'binary' },
                  productId: { type: 'string' },
                  queueNonce: { type: 'string', pattern:'^[a-f0-9]{64}$', description:'Required when the queue is enabled. Use the original queue ticket.' },
                  garment_type: { type: 'string', enum: ['upper'] },
                  quality: { type: 'string', enum: ['standard'] },
                  shopper_consent: { type: 'string', enum: ['true'], description: 'Explicit permission for transient try-on processing.' },
                  privacy_policy_version: { type: 'string', enum: ['2026-10-18'] },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Approved PNG result. Confirm receipt of the full image within five minutes using POST /tryons/{id}/confirm.',
            headers: {
              'X-DrapixAI-TryOn-Result-Id': { schema: { type: 'string', pattern: '^[1-9][0-9]{0,9}$' } },
              'X-DrapixAI-Delivery-Nonce': { schema: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
            },
            content: { 'image/png': { schema: { type: 'string', format: 'binary' } } },
          },
          '422': { description: 'Quality gate rejected the result. No usage unit is consumed.', content: { 'application/json': { schema: errorSchema } } },
          '409': { description: 'Duplicate request is processing, or its transient response bytes are no longer retained.', content: { 'application/json': { schema: errorSchema } } },
          '429': { description: 'Quota or rate limit exceeded', content: { 'application/json': { schema: errorSchema } } },
        },
      },
    },
    '/tryons/{id}/confirm': {
      post: {
        summary: 'Confirm delivery of an approved preview once',
        description: 'Use the same scoped credential and result ID. Send the lowercase SHA-256 hex digest of the UTF-8 string nonce:hexHash, where hexHash is the lowercase SHA-256 of the exact image bytes. Retry only this confirmation after a transient error.',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string', pattern: '^[1-9][0-9]{0,9}$' } }],
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['proof'], properties: { proof: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
        } } } },
        responses: {
          '204': { description: 'Delivery confirmed. Repeating this confirmation adds no charge.' },
          '404': { description: 'Delivery unavailable or proof invalid.' },
          '429': { description: 'Request limit reached.' },
        },
      },
    },
    '/tryons/{id}': {
      get: {
        summary: 'Read tenant-scoped try-on metadata',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Try-on metadata' }, '404': { description: 'Not found' } },
      },
    },
    '/usage': {
      get: {
        summary: 'Read successful try-on usage, quota, remaining capacity, and exact billing-period boundaries',
        responses: {
          '200': {
            description: 'Usage summary',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    environment: { enum: ['live', 'sandbox'] },
                    period: { type: ['string', 'null'] },
                    period_start: { type: ['string', 'null'], format: 'date-time' },
                    period_end: { type: ['string', 'null'], format: 'date-time' },
                    approved_tryons: { type: 'integer', minimum: 0 },
                    quota: { type: ['integer', 'null'], minimum: 0 },
                    remaining: { type: ['integer', 'null'], minimum: 0 },
                    billing_mode: { enum: ['monthly_metered'] },
                    currency: { enum: ['INR'] },
                    unit_amount_minor: { type: 'integer' },
                    accrued_amount_minor: { type: 'integer' },
                    active: { type: 'boolean' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/webhook-endpoints': {
      get: { summary: 'List webhook endpoints', responses: { '200': { description: 'Endpoint list' } } },
      post: {
        summary: 'Register a signed HTTPS webhook endpoint',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['url', 'events'],
                properties: {
                  url: { type: 'string', format: 'uri' },
                  events: { type: 'array', items: { enum: ['tryon.completed', 'tryon.rejected'] } },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'Endpoint and one-time signing secret' } },
      },
    },
    '/webhook-endpoints/{id}': {
      delete: {
        summary: 'Disable a tenant-owned webhook endpoint',
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '204': { description: 'Disabled' }, '404': { description: 'Not found' } },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
    },
    schemas: { Error: errorSchema },
  },
} as const;

export default openApiV1;

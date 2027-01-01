import { createPublicKey, verify } from 'node:crypto';
import { cells, check, digest, packages, sha } from './core.mjs';
import { validWindow } from './bindings.mjs';

export const signatureInput = encoded => Buffer.from('drapixai.private-parity.v1\n' + encoded, 'ascii');

// Apply the same exclusion before the runner sends photos and before the
// operator listener accepts a product. The pair manifest still needs review.
const draped = /(?:^|[^a-z0-9])(?:sarees?|saris?|dupattas?|shawls?|multi[\W_]*wrap(?:s|ped)?|drape[ds]?|draping)(?:$|[^a-z0-9])/i;
export function eligibleSku(id) {
  return typeof id==='string' && /^[\w.:-]{1,160}$/.test(id) && !draped.test(id);
}

export function receiptVerifier(config) {
  const key = createPublicKey({format:'der',type:'spki',key:Buffer.from(config.receiptPublicKey, 'base64url')});
  check(key.asymmetricKeyType==='ed25519' && key.export({format:'der',type:'spki'}).toString('base64url')
    ===config.receiptPublicKey,'OPERATOR_KEY');
  return key;
}

export function authenticateReceipt(headers, encoded, config) {
  const signature = headers.get('x-drapixai-qualification-signature');
  check(/^[\w-]{86}$/.test(signature || '') && verify(null,signatureInput(encoded),
    receiptVerifier(config),Buffer.from(signature,'base64url')),'RECEIPT_SIGNATURE');
}

// This is a separate operator process, never part of the merchant API.
export function requirePrivateWindow(env, config) {
  check(env.DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED==='1' &&
    env.DRAPIXAI_ENV==='offline-evaluation' && env.DRAPIXAI_API_ENVIRONMENT==='sandbox' &&
    env.NODE_ENV!=='production' && !env.DATABASE_URL && !env.DIRECT_URL && !env.REDIS_URL &&
    !env.DEBUG && !env.NODE_DEBUG && !env.PWDEBUG &&
    ['PUBLIC_ENROLLMENT_ENABLED','PUBLIC_REGISTRATION_ENABLED','TRYON_INTAKE_ENABLED',
     'METERED_API_ENABLED','RAZORPAY_BILLING_ENABLED','STRIPE_BILLING_ENABLED','STRIPE_LIVE_MODE']
      .every(k=>env['DRAPIXAI_'+k]==='0'),'QUALIFICATION_CLOSED');
  check(digest(config?.apiImageSha256) && config.apiImageSha256===env.DRAPIXAI_STEP3_API_IMAGE_SHA256 &&
    config.exclusiveDevice===true && config.offline===true && config.encryptedStorage===true &&
    config.nonBillable===true && config.task==='parity','PRIVATE_IMAGE');
  validWindow(config);
}

export function checkOperatorKeys(config,scope,keys) {
  receiptVerifier(config);
  const modes = new Set();
  for (const [cell, pin] of Object.entries(scope.fineTunedPackageSha256)) {
    if (!pin) continue;
    const mode = cell.endsWith('-hd') ? 'hd' : 'standard';
    check(cells.includes(cell) && pin===packages[mode],'SDK_FAMILY_UNSUPPORTED');
    check(typeof keys[mode]==='string' && /^dpx_[\w-]{43}$/.test(keys[mode]) &&
      sha(keys[mode])===config.operatorKeySha256?.[mode],'OPERATOR_KEY');
    modes.add(mode);
  }
  check(modes.size>0 && new Set([...modes].map(mode=>keys[mode])).size===modes.size,'OPERATOR_KEY');
}

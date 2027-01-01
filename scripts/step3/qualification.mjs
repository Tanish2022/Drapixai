// Isolated Step 3 transport. No application bootstrap, ledger, DB, Redis or public
// inference fallback. Only the operator launcher can supply the real worker.
import { createRequire } from 'node:module';
import { createPublicKey, randomBytes, randomInt, sign, timingSafeEqual } from 'node:crypto';
import { check, checkProfile, checkQuality, checkSafety, digest, garmentType, profile, sha } from './core.mjs';
import { authorize, validWindow } from './bindings.mjs';
import { checkOperatorKeys, eligibleSku, requirePrivateWindow, signatureInput } from './qualification-auth.mjs';

const require = createRequire(new URL('../../apps/api/package.json',import.meta.url));
const web = 'https://staging.drapixai.com';
const apiHost = 'staging-api.drapixai.com';
const random = () => randomBytes(32).toString('hex');
const ttl = 60_000;

export function qualificationHandler({plan, keys, signer, render, env=process.env}) {
  const {config:c, scope, commit, pairs, manifestSha256} = plan;
  requirePrivateWindow(env,c);
  authorize({task:'parity',commit,scope,inputHash:manifestSha256,config:c});
  checkOperatorKeys(c,scope,keys);
  check(signer.type==='private' && signer.asymmetricKeyType==='ed25519' &&
    createPublicKey(signer).export({format:'der',type:'spki'}).toString('base64url')===
      c.receiptPublicKey,'OPERATOR_KEY');
  const express = require('express'), multer = require('multer'), sharp = require('sharp');
  const upload = fields => multer({storage:multer.memoryStorage(), limits:{
    files:1,fileSize:10*1024*1024,fields,parts:fields+2,fieldSize:256,fieldNameSize:48,
  }}).single('person_image');
  const standardUpload=upload(6);
  const onePieceUpload=upload(7); // optional dress/jumpsuit/one_piece field plus SDK queue nonce
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.enable('strict routing');
  app.enable('case sensitive routing');
  const catalog = new Map(), sessions = new Map();
  const run = sha(JSON.stringify(c));
  for (const row of pairs) {
    const type=garmentType(row.family);
    const product = c.productIds[row.case_hash];
    for (const mode of ['standard','hd']) {
      const cell = row.family+'-'+mode;
      if (!scope.fineTunedPackageSha256[cell]) continue;
      const key = mode+':'+product;
      check(eligibleSku(product) && !catalog.has(key),'APPROVED_SKUS');
      catalog.set(key,{row,product,mode,type});
    }
  }
  let busy = false;
  const deny = res => res.status(403).end();
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff');
    requirePrivateWindow(env,c);
    if (req.headers.host!==apiHost || req.originalUrl!==req.path || req.headers.cookie) return deny(res);
    if (req.headers.origin) {
      if (req.headers.origin!==web || !['/sdk/validate','/sdk/queue','/sdk/tryon','/sdk/delivery'].includes(req.path))
        return deny(res);
      res.set('Access-Control-Allow-Origin',web).vary('Origin')
        .set('Access-Control-Allow-Methods','POST')
        .set('Access-Control-Allow-Headers','Authorization, Content-Type, X-DrapixAI-Eligibility')
        .set('Access-Control-Expose-Headers','X-DrapixAI-TryOn-Result-Id, X-DrapixAI-Delivery-Nonce');
      if (req.method==='OPTIONS') return res.status(204).end();
    }
    next();
  });
  app.get('/health',(_req,res)=>res.set('X-DrapixAI-Private-Parity',
    commit+':'+c.apiImageSha256+':sandbox:nonbillable:receipt-v1').json({status:'ok'}));
  const json = express.json({limit:'2kb',inflate:false});
  function exchange(path) {
    return (req,res)=>{
      const sdk = path==='sdk';
      const body=req.body, ids=sdk?body?.productIds:body?.product_ids;
      const challenge=body?.qualificationNonce;
      const auth=req.headers.authorization;
      if (!auth || req.headers['sec-fetch-site'] || !digest(challenge) || !Array.isArray(ids) ||
          ids.length!==1 || typeof ids[0]!=='string' ||
          (sdk ? body.channel!=='web' : JSON.stringify(body.scopes)!=='["api:tryon"]')) return deny(res);
      const mode = ['standard','hd'].find(m=>keys[m] &&
        timingSafeEqual(Buffer.from(sha(auth)),Buffer.from(sha('Bearer '+keys[m]))));
      const match = mode && catalog.get(mode+':'+ids[0]);
      if (!match) return deny(res);
      for (const [id,s] of sessions) if (s.until<=Date.now()) sessions.delete(id);
      if (sessions.size>=32) return res.status(429).end();
      const token=(sdk?'dpxsf_':'dpxapi_')+random();
      sessions.set(sha('Bearer '+token),{...match,path,challenge,until:Date.now()+ttl});
      return res.json(sdk ? {token,productIds:ids,channel:'web'} :
        {access_token:token,product_ids:ids,environment:'sandbox'});
    };
  }
  app.post('/v1/tokens',json,exchange('direct'));
  app.post('/sdk/storefront-token',json,exchange('sdk'));
  app.use((req,res,next)=>{
    const s=sessions.get(sha(req.headers.authorization || ''));
    if (!s || s.until<=Date.now() || (s.path==='sdk'
      ? !req.path.startsWith('/sdk/') || req.headers.origin!==web
      : req.path!=='/v1/tryons' || req.headers.origin)) return deny(res);
    res.locals.session=s;
    next();
  });
  app.post('/sdk/validate',json,(req,res)=>{
    const s=res.locals.session;
    if (s.used || req.body?.productId!==s.product ||
        (req.body.garmentType===undefined ? 'upper' : req.body.garmentType)!==s.type ||
        Object.keys(req.body).some(k=>k!=='productId' && k!=='garmentType')) return deny(res);
    s.validated=true;
    res.json({valid:true,garmentType:s.type,subscriptionQuality:s.mode,queueEnabled:true});
  });
  app.post('/sdk/queue',json,(req,res)=>{
    const s=res.locals.session;
    if (!s.validated || s.used || req.body?.productId!==s.product || !digest(req.body.queueNonce) ||
      (s.queue && s.queue!==req.body.queueNonce)) return deny(res);
    if (req.body.cancel) { s.used=true; return res.status(204).end(); }
    s.queue=req.body.queueNonce;
    res.json({ready:!busy,position:1,estimateSeconds:1});
  });
  app.post('/sdk/delivery',json,(req,res)=>{
    const s=res.locals.session;
    if (!s.proof || req.body?.resultId!==s.resultId || req.body.proof!==s.proof) return deny(res);
    // The private receipt acknowledges only these bytes. Never settle a charge.
    res.status(204).end();
  });
  app.post(['/v1/tryons','/sdk/tryon'],(req,res,next)=>{
    const s=res.locals.session;
    if (busy || s.used || req.headers['x-drapixai-eligibility']!=='adult' ||
        (s.path==='sdk' ? !s.queue : !/^[\w-]{16,128}$/.test(req.headers['idempotency-key'] || '')))
      return deny(res);
    s.used=true;
    busy=true;
    // Admit a single multipart body. Keep the slot until the worker settles,
    // including a disconnect while inference is in flight.
    const release=()=>{busy=false;};
    const aborted=()=>release();
    req.once('aborted',aborted);
    const parse=s.type==='one-piece' && s.path==='sdk' ? onePieceUpload : standardUpload;
    parse(req,res,error=>{
      req.off('aborted',aborted);
      if (req.aborted) return;
      if (error) { release(); return deny(res); }
      issue(req,res,s).finally(release).catch(next);
    });
  });

  async function issue(req,res,s) {
    const {row,product,mode,path,challenge}=s;
    const body=req.body;
    const person=req.file?.buffer;
    const subcategory=body.garment_category;
    const hasSubtype=subcategory!==undefined;
    if (hasSubtype && (s.type!=='one-piece' || !['dress','jumpsuit','one_piece'].includes(subcategory))) return deny(res);
    if (!person || req.file.mimetype!=='image/png' || sha(person)!==row.person_sha256 ||
      body.productId!==product || body.garment_type!==s.type || body.quality!==mode ||
      body.privacy_policy_version!=='2026-10-18' || body.shopper_consent!=='true' ||
      body.queueNonce!==s.queue || Object.keys(body).length!==(path==='sdk'?6:5)+Number(hasSubtype)) return deny(res);
    requirePrivateWindow(env,c);
    validWindow(c,12000);
    check(s.until>Date.now(),'SESSION');
    const p=profile(row.family,mode,parseInt(row.case_hash.slice(0,8),16));
    check(scope.fineTunedPackageSha256[row.family+'-'+mode]===p.packageSha256,'SCOPE');
    const requestId=random();
    const signal=AbortSignal.timeout(12000);
    const result=await render({row,person,profile:p,id:requestId,signal});
    checkProfile(result,p);
    checkSafety(result);
    checkQuality(result);
    check(result.id===requestId && result.completed===true && result.transientOnly===true && result.billable===false &&
      result.caseHash===row.case_hash && result.photoType===row.photo_type &&
      sha(result.bytes)===result.outputSha256,'WORKER_RECEIPT');
    // Validate and canonicalize only the isolated, pre-export comparison bytes.
    // Worker PNG metadata includes a fresh UUID. Never change the shared SDK export.
    const options={limitInputPixels:864*1296,failOn:'warning'};
    const meta=await sharp(result.bytes,options).metadata();
    const [w,h]=p.canvas.split('x').map(Number);
    check(meta.format==='png' && meta.width<=w && meta.height<=h && meta.channels===3 &&
      meta.space==='srgb' && meta.depth==='uchar' && !meta.pages,'PIXELS');
    const rgb=await sharp(result.bytes,options).raw().toBuffer();
    check(sha(rgb)===result.rgbSha256,'WORKER_PIXELS');
    const bytes=await sharp(rgb,{raw:{width:meta.width,height:meta.height,channels:3}}).png().toBuffer();
    const receipt={...p,requestId,challenge,run,path,releaseCommit:commit,imageSha256:c.apiImageSha256,
      environment:'sandbox',billable:result.billable,cacheHit:false,preDisclosure:true,
      safe:result.safe,croppedCorrectly:result.croppedCorrectly,score:result.score,candidates:result.candidates,
      warnings:result.warnings,productId:product,caseHash:row.case_hash,photoType:row.photo_type,
      personSha256:row.person_sha256,garmentSha256:row.garment_sha256,width:meta.width,height:meta.height,
      rgbSha256:result.rgbSha256,outputSha256:sha(bytes)};
    const encoded=Buffer.from(JSON.stringify(receipt)).toString('base64url');
    signal.throwIfAborted();
    requirePrivateWindow(env,c);
    check(s.until>Date.now() && !res.destroyed,'SESSION');
    if(path==='sdk'){
      const nonce=random();
      s.resultId=randomInt(1,2**31);
      s.proof=sha(nonce+':'+receipt.outputSha256);
      res.set('X-DrapixAI-TryOn-Result-Id',String(s.resultId)).set('X-DrapixAI-Delivery-Nonce',nonce);
    }
    res.set('X-DrapixAI-Qualification-Receipt',encoded)
      .set('X-DrapixAI-Qualification-Signature',sign(null,signatureInput(encoded),signer).toString('base64url'))
      .type('png').send(bytes);
  }
  app.use((_req,res)=>res.status(404).end());
  app.use((_error,_req,res,_next)=>res.status(503).end());
  return app;
}

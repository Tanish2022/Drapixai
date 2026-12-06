// Read-only, scoped legal evidence collection. Never imports/loads a model,
// traverses credentials/customer uploads, downloads weights or calls a service.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const root=process.cwd(),out=path.join(root,'runtime/launch-evidence/task14-20261027');
assert.ok(!fs.existsSync(path.join(out,'inventory.json')),'Preserve existing evidence');
fs.mkdirSync(out,{recursive:true});
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const hashFile=async file=>{const before=fs.lstatSync(file);assert.ok(before.isFile()&&!before.isSymbolicLink(),'Regular files only');const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);const after=fs.statSync(file);assert.equal(after.size,before.size);assert.equal(after.mtimeMs,before.mtimeMs,'File changed while hashing');return {bytes:before.size,sha256:hash.digest('hex')};};
const report={date:'2026-10-27',scope:'Scoped local model/media/policy inventory; hashes and metadata are not commercial permission, provenance certification or legal approval',models:[],media:[],policySources:{},requiredLocations:[],unresolved:[]};
const modelRoot=path.join(root,'models/catvton');
async function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(entry.name.startsWith('.'))continue;const file=path.join(dir,entry.name);assert.ok(!entry.isSymbolicLink(),'Do not follow model links');if(entry.isDirectory())await walk(file);else if(/\.(?:safetensors|pth|pkl|onnx|bin)$/.test(entry.name)){
 const relative=path.relative(modelRoot,file).replaceAll('\\','/'),row={path:'models/catvton/'+relative,...await hashFile(file)};
 const metadata=path.join(modelRoot,'.cache/huggingface/download',relative+'.metadata');
 if(fs.existsSync(metadata)){assert.ok(fs.statSync(metadata).size<2048);const lines=fs.readFileSync(metadata,'utf8').trim().split(/\r?\n/);if(/^[a-f0-9]{40}$/.test(lines[0])&&/^[a-f0-9]{64}$/.test(lines[1]))row.localDownloadMetadata={claimedRevision:lines[0],claimedSha256:lines[1],matchesFile:lines[1]===row.sha256};}
 report.models.push(row);
}}}
await walk(modelRoot);
const u2net=path.join(process.env.USERPROFILE || '', '.u2net/u2net.onnx');
if(fs.existsSync(u2net))report.models.push({path:'USERPROFILE/.u2net/u2net.onnx',...await hashFile(u2net)});
for(const name of ['models/stable-diffusion-inpainting','models/sd-vae-ft-mse','models/model-lock.json'])report.requiredLocations.push({path:name,present:fs.existsSync(path.join(root,name))});
for(const entry of fs.readdirSync(path.join(root,'apps/web/public'),{withFileTypes:true})){if(entry.isFile()&&/\.(?:png|jpe?g|webp|ico|svg)$/.test(entry.name)){const file='apps/web/public/'+entry.name;report.media.push({path:file,...await hashFile(file),rightsEvidence:'not established by this hash'});}}
const sources=['deploy/release/standard-catvton-rc1.env','drapixai_ai/configs/settings.py','drapixai_ai/engines/catvton.py','drapixai_ai/patches/catvton-local-vae.patch','drapixai_ai/preprocess/garment_analyzer.py','drapixai_ai/third_party/CatVTON/LICENSE','drapixai_ai/third_party/CatVTON/README.md','drapixai_ai/third_party/CatVTON/model/pipeline.py','drapixai_ai/third_party/CatVTON/model/cloth_masker.py','models/catvton/README.md','apps/web/app/lib/business-details.ts','apps/web/app/components/LegalPage.tsx','apps/web/app/privacy/page.tsx','apps/web/app/terms/page.tsx','apps/web/app/cookies/page.tsx','apps/web/app/refund-policy/page.tsx','apps/api/src/legal/terms-metadata.json','apps/api/src/legal/terms-2026-10-21.json','apps/api/src/lib/privacy.ts','.venv/Lib/site-packages/rembg/session_factory.py','.venv/Lib/site-packages/rembg/bg.py','.venv/Lib/site-packages/rembg/sessions/u2net.py','apps/web/node_modules/lucide-react/LICENSE'];
for(const file of sources)if(fs.existsSync(file))report.policySources[file]=await hashFile(file);
report.terms=JSON.parse(fs.readFileSync('apps/api/src/legal/terms-metadata.json','utf8'));
const git=(args,cwd=root)=>spawnSync('git',['-c','core.fsmonitor=false',...args],{cwd,encoding:'utf8',windowsHide:true});
const checkout=path.join(root,'drapixai_ai/third_party/CatVTON');
const revision=git(['rev-parse','HEAD'],checkout);assert.equal(revision.status,0);report.catvtonCheckoutRevision=revision.stdout.trim();assert.equal(report.catvtonCheckoutRevision,'7818397f25613beedb3d861a34769f607cfcf3b1');
const patch=git(['apply','--reverse','--check',path.join(root,'drapixai_ai/patches/catvton-local-vae.patch')],checkout);assert.equal(patch.status,0,'Expected existing local patch must be recognized');report.existingProductionPatchRecognized=true;
const prior=JSON.parse(fs.readFileSync('runtime/launch-evidence/task13-embedded-20261027/report.json','utf8'));
const ai=Object.entries(prior.sourceSha256).filter(([file])=>file.startsWith('drapixai_ai/'));for(const[file,hash]of ai)assert.equal((await hashFile(file)).sha256,hash,file+' changed');report.aiFilesUnchanged=ai.length;
const gates=JSON.parse(fs.readFileSync('deploy/launch-gates.json','utf8')),original=git(['show','HEAD:deploy/launch-gates.json']);assert.equal(original.status,0);assert.deepEqual(gates.releaseEvidence,JSON.parse(original.stdout).releaseEvidence);assert.equal(gates.releaseEvidence.length,22);report.original22ReleaseEvidenceUnchanged=true;
assert.equal(report.policySources['deploy/release/standard-catvton-rc1.env'].sha256,'b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762');
report.unresolved.push('Written commercial permission and qualified approval not evidenced by this inventory','Original base-model pinned URL unavailable to browser; mirror is not silently substituted','Base/VAE absent at named local provision locations; other caches/deployed mounts not exhaustively searched','Nested vendor/source versions and notices require a complete release SBOM and rights mapping','No legal approval artifact created; no model loaded or changed');
report.collectedAt=new Date().toISOString();
fs.writeFileSync(path.join(out,'inventory.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({modelFiles:report.models.length,mediaFiles:report.media.length,aiFilesUnchanged:report.aiFilesUnchanged,metadataMatches:report.models.filter(r=>r.localDownloadMetadata?.matchesFile).length,inventorySha256:digest(fs.readFileSync(path.join(out,'inventory.json'))),evidence:'runtime/launch-evidence/task14-20261027/inventory.json'}));

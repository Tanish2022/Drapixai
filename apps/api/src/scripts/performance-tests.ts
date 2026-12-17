import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { unavailableStorefrontProducts } from '../lib/catalog-matching';
import { STOCK_UPPER_CACHE } from '../lib/stock-fashn-receipt';
import { recordHomeVital } from '../lib/operational-metrics';
import { createSlowRequestTracer } from '../lib/slow-tracing';

async function main() {
  const ids = Array.from({length:50}, (_, i) => 'product-' + i);
  let reads = 0;
  const db = {
    garmentMatch: { findMany: async (args: any) => {
      reads++;
      assert.deepEqual(args.where, { userId: 7, status: 'confirmed', confirmedProductId: {in:ids} });
      const matches = ids.slice(0,-1).map(id => ({confirmedProductId:id,garmentId:id}));
      return [...matches, matches[2]];
    }},
    garment: { findMany: async (args: any) => {
      reads++;
      assert.equal(args.where.userId,7);
      return ids.filter(id=>args.where.garmentId.in.includes(id)).map(id=>({
        garmentId:id,garmentType:'upper',status:id===ids[0]?'rejected':'ready',
        cacheKey:id===ids[1]?'stale':STOCK_UPPER_CACHE+':approved',
      }));
    }},
  };
  assert.deepEqual(await unavailableStorefrontProducts(db as unknown as PrismaClient,7,ids),[ids[0],ids[1],ids[2],ids[49]]);
  assert.equal(reads,2);
  assert.equal(recordHomeVital({metric:'LCP',rating:'good',consent:true}),true);
  for (const value of [null,{}, {metric:'LCP',rating:'good',consent:false},
    {metric:'LCP',rating:'good',consent:true,email:'private'}, {metric:'raw-path',rating:'good',consent:true}]) {
    assert.equal(recordHomeVital(value),false);
  }
  const payloads: string[] = [];
  const server = createServer(async (req,res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    payloads.push(Buffer.concat(chunks).toString());
    res.writeHead(200,{'content-type':'application/json'}).end('{}');
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const tracer = createSlowRequestTracer('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/v1/traces');
    const now = Date.now();
    tracer.observe('POST','/sdk/garments/private-user-input','/garments/:id',200,now-700,now);
    tracer.observe('GET','/health','/health',200,now-10,now);
    await tracer.shutdown();
    assert.equal(payloads.length,1);
    const spans = JSON.parse(payloads[0]).resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length,1);
    assert.equal(spans[0].name,'POST /sdk/garments/:id');
    assert.ok(!payloads[0].includes('private-user-input'));
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
  console.log('PASS 50-product tenant-scoped approval in two reads, bounded consented ratings, slow-only trace delivered to local OTLP collector');
}
void main().catch(error=>{ console.error(error); process.exitCode=1; });

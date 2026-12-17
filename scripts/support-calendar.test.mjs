import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supportTargets } from '../apps/web/app/contact/support-calendar.ts';

for (const [received,callback,email] of [
  ['2026-12-14T07:30Z','2026-12-16','2026-12-17'],
  ['2026-12-18T18:29Z','2026-12-21','2026-12-22'],
  ['2026-12-18T18:30Z','2026-12-22','2026-12-23'],
  ['2026-12-19T14:00Z','2026-12-22','2026-12-23'],
  ['2026-12-20T07:00Z','2026-12-22','2026-12-23'],
  ['2026-12-31T02:00Z','2027-01-02','2027-01-04'],
]) test('IST callback and email deadlines for '+received,()=>{
  assert.deepEqual(supportTargets(new Date(received)),{
    callback:new Date(callback+'T13:30Z'),email:new Date(email+'T13:30Z'),
  });
});

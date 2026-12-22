import assert from 'node:assert';
import {
  buildGarmentDecisionEmail,
  buildOtpEmail,
  buildTrialReminderEmail,
  buildWelcomeEmail,
} from '../services/email-templates';

const templates = [
  buildOtpEmail('123456', 'signup'),
  buildOtpEmail('654321', 'password_reset'),
  buildWelcomeEmail('Example <Brand>'),
  buildGarmentDecisionEmail('SKU-<1042>', 'rejected', '<script>alert(1)</script>'),
  buildTrialReminderEmail(new Date('2027-01-01T12:00:00Z')),
  buildOtpEmail('111222', 'email_change_current'),
  buildOtpEmail('333444', 'email_change_new'),
  buildGarmentDecisionEmail('SKU-1043', 'approved'),
  buildTrialReminderEmail(new Date('2027-01-01T12:00:00Z'),{mode:'test',quality:'standard',plan:'growth',currency:'INR',amountMinor:12345}),
];

for (const template of templates) {
  assert(template.subject.trim().length > 0, 'Every email needs a subject');
  assert(template.text.trim().length > 0, 'Every email needs a plain-text fallback');
  assert(template.html.startsWith('<!doctype html>'), 'Every HTML email needs a document shell');
  assert(template.html.includes('drapixai_wordmark.webp'), 'Every HTML email must use the canonical wordmark');
  assert(!template.html.toLowerCase().includes('<script'), 'Email templates must not contain scripts');
  assert(!template.html.toLowerCase().includes('tracking-pixel'), 'Email templates must not contain tracking pixels');
}

for (const body of [templates[8].html,templates[8].text]) {
  for (const term of ['growth','INR 123.45','01 Jan 2027 12:00:00 GMT','Test mode only']) assert(body.includes(term));
}
const live = buildTrialReminderEmail(new Date('2027-01-01T12:00:00Z'),
  {mode:'live',quality:'hd',plan:'growth',currency:'USD',amountMinor:12345});
for (const body of [live.subject,live.text,live.html]) assert(!/test mode|test subscription|no real payment/i.test(body));
for (const body of [live.text,live.html]) {
  for (const term of ['growth (HD)','USD 123.45','01 Jan 2027 12:00:00 GMT','charge your payment method automatically']) assert(body.includes(term));
}
assert(!templates[4].text.includes('AutoPay'));
const rejected = templates[3];
assert(rejected.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Dynamic review text must be HTML escaped');
assert(!rejected.html.includes('<script>alert(1)</script>'), 'Dynamic review text must never create executable markup');

const welcome = templates[2];
assert(welcome.text.includes('Your brand workspace is ready'));
assert(welcome.html.includes('never used to train AI models'));

console.log('Transactional email template tests passed.');

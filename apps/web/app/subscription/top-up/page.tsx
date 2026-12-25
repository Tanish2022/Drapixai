'use client';

import { useEffect, useState } from 'react';
import { requestJson } from '../../lib/user-feedback';

type Order = { orderId:string; keyId:string; amountMinor:number; currency:'INR'|'USD'; credits:number };

export default function CreditCheckout() {
  const [order,setOrder] = useState<Order>();
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    const controller = new AbortController();
    const id = new URLSearchParams(window.location.search).get('id') ?? '';
    requestJson<Order>('/api/dashboard/proxy/billing/razorpay/pay-top-up?id='+encodeURIComponent(id),
      {cache:'no-store',signal:controller.signal}).then(result=>{
      if (!/^rzp_test_[a-zA-Z0-9]+$/.test(result.keyId) || !/^order_[a-zA-Z0-9]+$/.test(result.orderId)
        || !['INR','USD'].includes(result.currency) || !Number.isSafeInteger(result.amountMinor) || result.amountMinor<=0) {
        throw Error('Invalid test checkout');
      }
      if (!controller.signal.aborted) setOrder(result);
    }).catch(()=>{if (!controller.signal.aborted) setFailed(true);});
    return ()=>controller.abort();
  },[]);
  return <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg space-y-5 px-6 py-16">
    <h1 className="text-3xl font-bold">Review your test top-up</h1>
    {order ? <>
      <p>{order.credits} credits · {new Intl.NumberFormat(undefined,{style:'currency',currency:order.currency}).format(order.amountMinor/100)}</p>
      <p>Use test payment details only. Credits appear after the payment is verified. They expire after 90 days or on effective cancellation.</p>
      <form action="https://api.razorpay.com/v1/checkout/embedded" method="post">
        <input type="hidden" name="key_id" value={order.keyId}/>
        <input type="hidden" name="order_id" value={order.orderId}/>
        <input type="hidden" name="amount" value={order.amountMinor}/>
        <input type="hidden" name="currency" value={order.currency}/>
        <input type="hidden" name="name" value="DrapixAI"/>
        <input type="hidden" name="description" value="Test subscription credits"/>
        <input type="hidden" name="callback_url" value={window.location.origin+'/api/top-up-return'}/>
        <input type="hidden" name="cancel_url" value={window.location.origin+'/subscription'}/>
        <button className="min-h-11 bg-[#183f32] px-5 text-white">Continue to Razorpay test checkout</button>
      </form>
    </> : <p role="status">{failed?'This order is unavailable. Check your latest balance.':'Verifying order…'}</p>}
    <a className="block underline" href="/subscription">Return to subscription</a>
  </main>;
}

'use client';

import { useEffect, useState } from 'react';
import { supportTargets } from './support-calendar';

export default function SupportTargets() {
  const [targets,setTargets] = useState<ReturnType<typeof supportTargets>>();
  useEffect(() => {
    const update = () => setTargets(supportTargets(new Date()));
    update();
    const clock = window.setInterval(update,60000);
    window.addEventListener('pageshow',update);
    return () => {
      window.clearInterval(clock);
      window.removeEventListener('pageshow',update);
    };
  },[]);
  const format = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',weekday:'short',day:'numeric',month:'short'});
  return <>
    Our planned support hours are Monday to Saturday, 10 AM to 7 PM IST. We aim to return calls within two business days and send a first human email reply within three. We count from the next business day and skip Sundays.
    {targets && <span className="mt-2 block font-semibold">For a request today, the callback target is {format.format(targets.callback)} and the email target is {format.format(targets.email)}, both by 7 PM IST.</span>}
  </>;
}

// IST is UTC+05:30 year-round. Iterate civil dates, independent of browser zone.
export function supportTargets(received: Date) {
  const offset = 330 * 60000;
  const local = new Date(received.getTime() + offset);
  if (!Number.isFinite(local.getTime())) throw Error('INVALID_REQUEST_DATE');
  const day = new Date(local);
  day.setUTCHours(19,0,0,0);
  const dates: Date[] = [];
  while (dates.length<3) {
    day.setUTCDate(day.getUTCDate()+1);
    if (day.getUTCDay()!==0) dates.push(new Date(day.getTime()-offset));
  }
  return { callback:dates[1], email:dates[2] };
}

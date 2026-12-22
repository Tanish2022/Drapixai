// This is navigation only. Never read, log or trust payment data from the browser.
export function POST() {
  return new Response(null, {status:303,headers:{Location:'/subscription','Cache-Control':'no-store'}});
}

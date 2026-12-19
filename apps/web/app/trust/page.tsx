import Link from 'next/link';
import LegalPage from '../components/LegalPage';

const link = 'inline-flex min-h-11 items-center font-semibold text-[#183f32] underline underline-offset-4';

export default function TrustCenter() {
  return <LegalPage
    eyebrow="Security and privacy"
    title="Trust Center"
    summary="Learn how a try-on uses photos, how to secure your merchant account and where to report a problem."
    updatedLabel="Merchant and shopper guide · December 2026"
    sections={[
      { heading: 'Shopper photos', body: [
        'Only upload a photo you have permission to use. The person photo and preview are processed temporarily for that try-on. Neither is used for model training.',
        'Interrupted jobs can delay temporary file cleanup. A downloaded preview remains on your device. We keep separate records for consent, quality checks and billing. Merchant catalog photos are stored for reuse.',
        <Link key="privacy" className={link} href="/privacy">Read about retention and deletion requests</Link>,
      ] },
      { heading: 'Before shoppers take part', body: [
        'Store staff review the garment and test a private preview before inviting shoppers. Minors can participate only once verified guardian approval and withdrawal controls are available.',
        'Our launch targets are a five-minute window to reconnect and deletion of temporary previews 30 minutes after confirmed delivery. We are testing these controls before opening shopper access.',
      ] },
      { heading: 'Account protection', body: [
        'Use a unique password. In Settings, connect an authenticator and save the single-use recovery codes somewhere private. If your account requires a second factor, use your password and an authenticator or recovery code.',
        <Link prefetch={false} key="two-factor" className={link} href="/settings#two-factor">Manage two-factor authentication</Link>,
      ] },
      { heading: 'Store and API access', body: [
        'Verify store ownership before enabling try-on. Keep permanent API keys in your server’s secret manager. Give the browser a short-lived token for the selected product and domain.',
        'If a key may have been exposed, revoke it in Settings, replace it on your server and check recent usage. Keep secrets and shopper images out of logs and support messages.',
        <Link prefetch={false} key="keys" className={link} href="/settings#server-key">Manage your server key</Link>,
      ] },
      { heading: 'Cookies and performance', body: [
        'Website analytics and performance measurement are optional. Use Cookie preferences in the footer to review or withdraw your choices. Loading an external walkthrough video is a separate choice.',
        <Link key="cookies" className={link} href="/cookies">Review cookie controls</Link>,
      ] },
      { heading: 'Report a concern', body: [
        'Send the affected page, approximate time with time zone and a short description. For an account issue, include your customer ID. Never include a password, one-time code, private key, recovery code or photo.',
        <Link key="report" className={link} href="/contact">Contact DrapixAI</Link>,
        <Link key="status" className={link} href="/status">Check service status</Link>,
      ] },
    ]}
  />;
}

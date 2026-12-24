import { BUSINESS_DETAILS } from '@/app/lib/business-details';

export default function GrievanceContact() {
  return (
    <>
      <strong className="text-[#172019]">Tanish Patel — Designated Partner &amp; Grievance Officer</strong>
      <br />
      <a className="underline break-words" href={`mailto:${BUSINESS_DETAILS.email}`}>{BUSINESS_DETAILS.email}</a>
      {' · '}
      <a className="underline" href={BUSINESS_DETAILS.phoneHref}>{BUSINESS_DETAILS.phone}</a>
      <br />
      Registered office — {BUSINESS_DETAILS.address}.
      <br />
      For a privacy complaint, impersonation or intimate image abuse, describe the issue and
      give the page address or result reference if available. Please do not attach the image,
      identification documents, passwords or private access links.
    </>
  );
}

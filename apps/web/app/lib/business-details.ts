// Public business particulars supplied and confirmed by the owner in this chat.
// Certificate numbers, registry extracts and mailbox delivery were not examined.
export const BUSINESS_DETAILS = {
  legalName: 'DRAPIXAI SOFTWARE SOLUTIONS LLP',
  llpin: 'ADA-5756',
  address: 'A-104, Avadh Highland, S.P. Ring Road, Bhadaj, Ahmedabad, Gujarat 380060, India',
  email: 'support@drapixai.com',
  phone: '+91 63510 79022',
  phoneHref: 'tel:+916351079022',
} as const;

export function businessIdentitySections() {
  return [{
    heading: 'Business Identity',
    body: [
      'DrapixAI is the service name for this virtual try-on platform.',
      `Legal operator: ${BUSINESS_DETAILS.legalName}, registered in India with limited liability (LLPIN ${BUSINESS_DETAILS.llpin}).`,
      `Registered office: ${BUSINESS_DETAILS.address}.`,
    ],
  }];
}

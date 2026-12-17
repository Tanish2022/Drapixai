import { catalog, monthlyNames, pricePair } from './product-info';

export const trialDetailsUrl = '/pricing#paid-trial';
export const trialDays = catalog.trial.days;
export const trialPrice = pricePair(catalog.trial.amountMinor);
export const upiAvailable = catalog.trial.paymentMethods.INR.includes('upi');
const mandate = upiAvailable ? 'card or, in India, UPI AutoPay for INR' : 'card';
export const trialTerms = `${monthlyNames} require authorization for monthly payments by ${mandate}. Your plan renews at its monthly price after day ${trialDays} unless you cancel first.`;
export const trialAvailability = `Trial enrollment is currently ${catalog.trial.publicEnrollment}.`;

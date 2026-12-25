// Proposed public offers are separate from previously accepted checkout terms.
// This module is public copy only. It never grants service or billing access.
import offers from '../../../api/src/lib/launch-offers.json';
import { inr, unsupportedGarmentNotice } from './product-info';

export const { publicTrial, founders, pilot, topUp, developer } = offers;
export const trialRegionPrice = `${inr(publicTrial.amountMinor.INR)} in India or US$${publicTrial.amountMinor.USD / 100} equivalent elsewhere`;
export const deliveryRule = 'A try-on counts once when your store or app confirms delivery of an approved preview. Failed, rejected and duplicate requests do not count.';
export const pilotSummary = `The first ${pilot.brands} invited brands get ${pilot.days} days and up to ${pilot.quota} confirmed try-ons each, free of charge. Your team tests first, then invites shoppers.`;
export const trialSummary = `At public launch, the ${publicTrial.days}-day trial will include up to ${publicTrial.quota} Standard try-ons for ${trialRegionPrice}.`;
export const launchScope = 'We’re testing tops, bottoms and one-piece outfits separately in Standard and HD. Only approved combinations will open to shoppers. ' + unsupportedGarmentNotice;

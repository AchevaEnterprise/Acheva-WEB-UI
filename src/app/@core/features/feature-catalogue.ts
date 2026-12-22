/**
 * The features a university can have switched off (white-label §7). A
 * hand-kept copy of the API's `partners/utils/feature-catalogue.ts` keys
 * and labels and of `featureOffMessage` in `partners/utils/university-state.ts`;
 * the student and management portals hold the same copy. Change them
 * together.
 *
 * The API refuses an off feature's routes whatever a page shows. This copy
 * only keeps people from being offered what would be refused.
 */
export const FEATURE_KEYS = [
  'messaging',
  'moderation',
  'corrections',
  'transcripts',
  'transfers',
  'dues',
  'school-fees',
  'results-hold',
  'registration',
  'payment-deadlines',
  'management',
  'old-results',
  'alumni',
  'identity-check',
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

const LABELS: Readonly<Record<FeatureKey, string>> = {
  messaging: 'Messages',
  moderation: 'Moderation',
  corrections: 'Result Correction',
  transcripts: 'Academic record PDF',
  transfers: 'Department transfers',
  dues: 'Departmental dues',
  'school-fees': 'School fees',
  'results-hold': 'Results held until fees are paid',
  registration: 'Compulsory registration',
  'payment-deadlines': 'Payment reminders and the portal lock',
  management: 'Management portal',
  'old-results': 'Old results',
  alumni: 'Alumni accounts',
  'identity-check': 'ID check at sign-up',
};

/** Labels that read as plural ("Messages are…"). */
const PLURAL: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  'messaging',
  'transfers',
  'dues',
  'school-fees',
  'results-hold',
  'payment-deadlines',
  'old-results',
  'alumni',
]);

export const isFeatureKey = (value: unknown): value is FeatureKey =>
  typeof value === 'string' &&
  (FEATURE_KEYS as readonly string[]).includes(value);

/** The sentence a person reads when a page belongs to a feature that is off. */
export const featureOffMessage = (key: FeatureKey): string =>
  `${LABELS[key]} ${PLURAL.has(key) ? 'are' : 'is'} not available at your university.`;

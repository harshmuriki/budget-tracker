// Standing benefits of the cards you hold, kept by hand (Plaid and the issuers don't provide them).
// Cards match on Plaid's official name; a card that matches wrong can be pointed at an entry
// from the Which card? page (accounts.card_product).
//
// earn: categories use the app's own CATEGORIES (src/categories.js); merchants are names as they
// show on a statement. rate is per dollar, in the card's unit; pointCents is what one point or mile
// is roughly worth, so rate × pointCents = cents back per dollar.
// Check each card's terms when `updated` gets old.

export const CARD_CATALOG = [
  {
    id: 'capitalone-savor',
    issuer: 'Capital One',
    name: 'Capital One Savor',
    match: /\bsavor\b/i,
    network: 'Mastercard',
    annualFee: 0,
    foreignFee: false,
    unit: 'cash back',
    pointCents: 1,
    earn: [
      { rate: 3, categories: ['Dining'], note: 'Restaurants, cafes, bars, fast food, bakeries' },
      { rate: 3, categories: ['Groceries'], note: 'Grocery stores; not superstores like Walmart and Target' },
      { rate: 3, categories: ['Entertainment'], note: 'Movies, concerts, sports tickets, theme parks, zoos; not golf or cable' },
      { rate: 3, merchants: ['Netflix', 'Spotify', 'Hulu', 'Disney+', 'Max', 'YouTube Premium'], note: 'Popular streaming services' },
      { rate: 8, merchants: ['Capital One Entertainment'], note: 'Tickets bought through Capital One Entertainment' },
      { rate: 5, merchants: ['Capital One Travel'], note: 'Hotels, vacation rentals and rental cars booked through Capital One Travel' },
    ],
    base: 1,
    perks: [
      'No foreign transaction fees',
      'Hertz Five Star status',
      '50% off handcrafted drinks at Capital One Cafés',
      'Extended warranty on eligible purchases',
      'Wallet payments and third-party processors may not earn the bonus rate',
    ],
    updated: '2026-12',
  },
  {
    id: 'amex-delta-blue',
    issuer: 'American Express',
    name: 'Delta SkyMiles Blue American Express Card',
    match: /delta skymiles.*blue/i,
    network: 'American Express',
    annualFee: 0,
    foreignFee: false,
    unit: 'Delta miles',
    pointCents: 1.2,
    earn: [
      { rate: 2, merchants: ['Delta'], note: 'Bought directly from Delta: flights, upgrades, in-flight food and drinks' },
      { rate: 2, categories: ['Dining'], note: 'Restaurants worldwide, plus takeout and delivery in the US' },
    ],
    base: 1,
    perks: [
      'No foreign transaction fees',
      '20% back as a statement credit on Delta in-flight food and drinks',
      'Amex is not accepted everywhere, especially at small shops and abroad',
    ],
    updated: '2026-12',
  },
  {
    id: 'barclays-frontier',
    issuer: 'Barclays',
    name: 'Frontier Airlines World Mastercard',
    match: /frontier/i,
    network: 'Mastercard',
    annualFee: 99,
    foreignFee: false,
    unit: 'Frontier miles',
    pointCents: 1.1,
    earn: [
      { rate: 5, merchants: ['Frontier Airlines', 'flyfrontier.com'], note: 'Bought from Frontier; FrontierMiles members also earn the airline\'s own miles on top' },
      { rate: 3, categories: ['Dining'], note: 'Restaurants' },
    ],
    base: 1,
    perks: [
      '$99 annual fee',
      'Discount Den membership offered with the card',
      'Frontier miles are worth the most on Frontier award flights',
    ],
    updated: '2026-12',
  },
  {
    id: 'bilt-blue',
    issuer: 'Bilt',
    name: 'Bilt Blue Card',
    match: /\bbilt\b/i,
    network: 'Mastercard',
    annualFee: 0,
    foreignFee: false,
    unit: 'Bilt points',
    pointCents: 1.5,
    earn: [
      { rate: 1.25, categories: ['Housing'], note: 'Rent or mortgage paid through Bilt: up to 1.25x, and only once your other spending that month reaches 75% of the housing payment' },
    ],
    base: 1,
    perks: [
      'No foreign transaction fees',
      'Alternative to points: 4% back in Bilt Cash on everyday purchases (if you chose the Bilt Cash option); $30 of Bilt Cash unlocks points on $1,000 of rent',
      'Cell phone protection when you pay your phone bill with the card',
      'No points on tax payments',
    ],
    updated: '2026-12',
  },
];

const byId = new Map(CARD_CATALOG.map((c) => [c.id, c]));

/** The catalog entry for an account: your own choice first, then the first name that matches. */
export function matchCard(account) {
  if (account.card_product && byId.has(account.card_product)) return byId.get(account.card_product);
  const name = `${account.official_name || ''} ${account.name || ''}`;
  return CARD_CATALOG.find((c) => c.match.test(name)) || null;
}

/** A catalog entry without its RegExp, ready for JSON. */
export const cardJson = (c) => c && (({ match, ...rest }) => rest)(c);

export const catalogChoices = () => CARD_CATALOG.map((c) => ({ id: c.id, name: c.name, issuer: c.issuer }));

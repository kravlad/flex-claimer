// Values the Node tests share.

// A plain copy of a result made in a test context (another vm realm), so deepEqual compares values, not prototypes.
export const plain = value => JSON.parse(JSON.stringify(value));

// The words the generated email takes from the configuration, fixed here so that the tests do not follow config.json.
export const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};

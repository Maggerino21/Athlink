/**
 * Where a new player gets the app: our App Store page. It only opens once the
 * app is live there, so publish this together with the release. Until then the
 * TestFlight build in people's hands carries the TestFlight link.
 */
export const APP_DOWNLOAD_URL = 'https://apps.apple.com/app/id6846224576';

/**
 * The public privacy policy and terms (texts in docs/site). Empty hides the
 * links; Apple requires both to be reachable from inside the app.
 */
export const PRIVACY_URL = 'https://playerslounge.netlify.app/privacy.html';
export const TERMS_URL = 'https://playerslounge.netlify.app/terms.html';

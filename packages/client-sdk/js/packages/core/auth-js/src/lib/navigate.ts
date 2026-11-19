/**
 * Send the browser to `href`, the one way the client leaves a page after a redirect sign-in. Its
 * own module so a test can replace it: jsdom's `location.assign` can be neither spied on nor
 * followed.
 */
export function navigate(href: string): void {
  window.location.assign(href)
}

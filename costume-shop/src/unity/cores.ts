// The cores that loading may use. Every thread holds what it works on: a phone ends a page over its memory long before it is
// slow, and with four threads fewer a show is there a second later.
export function loadingCores(): number {
  const { hardwareConcurrency, userAgent = "", maxTouchPoints = 0 } = globalThis.navigator ?? {};
  // An iPad calls itself a Mac.
  const phone = /Android|iPhone|iPad|Mobile/.test(userAgent) || /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  return Math.min(hardwareConcurrency || 2, phone ? 4 : Infinity);
}

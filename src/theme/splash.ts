// Pure splash screen rules: no Next.js or React imports, so they can be unit-tested.

export const SPLASH_STORAGE_KEY = "dugout-splash";

/**
 * Blocking inline script for <head>: sets data-splash on <html> before the first paint when the
 * first page of the tab session is `/`. It is a self-contained IIFE over the globals `document`,
 * `location` and `sessionStorage`; the session is marked as seen on every path, and any failure
 * (blocked storage) means no splash.
 */
export const splashInitScript = `(function(){try{var k=${JSON.stringify(SPLASH_STORAGE_KEY)};var v=sessionStorage.getItem(k);sessionStorage.setItem(k,"1");if(v===null&&location.pathname==="/")document.documentElement.dataset.splash="on"}catch(e){}})();`;

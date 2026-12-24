import { defineMiddleware } from "astro:middleware";

// These pages moved to app.notwallet.eu. Released app versions still open the
// old URLs, so they redirect with path and query intact.
const MOVED = /^\/(a|t|buy-crypto)(\/|$)/;

export const onRequest = defineMiddleware(({ url, redirect }, next) =>
  MOVED.test(url.pathname)
    ? redirect(`https://app.notwallet.eu${url.pathname}${url.search}`, 302)
    : next(),
);

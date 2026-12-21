/**
 * `X-Robots-Tag: noindex` on every response Ritstjóri sends (register §C309, ruled 2026-12-21).
 *
 * Search engines had indexed some of the editor's pages. The header asks them to drop a page from
 * their index and not to add it again. index.js mounts this first, beside helmet, so static files,
 * redirects, errors and 404s carry it as well as pages.
 *
 * Deliberately not a robots.txt block (the same ruling): a crawler that may not fetch a page never
 * sees its header, so a page already in an index would stay there. A response nginx makes itself
 * (its port-80 redirect, a 502 while the server restarts, a 413 over its body limit) never reaches
 * this server and does not carry it.
 */
function noindex(req, res, next) {
  res.setHeader('X-Robots-Tag', 'noindex');
  next();
}

module.exports = { noindex };

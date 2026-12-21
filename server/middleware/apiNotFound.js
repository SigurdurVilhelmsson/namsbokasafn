/**
 * The JSON 404 for an /api path no route answers (register §C310).
 *
 * index.js mounts it below every API route and above the views router: that router ends in a
 * catch-all answering every unmatched path with the HTML 404 page, so mounted below it, as it was
 * until 2026-12-21, this handler never ran and an API client got HTML where it expected JSON.
 *
 * The message names the path from req.originalUrl. Under app.use('/api/*path', …) Express strips
 * the matched path from req.path, which is then '/', so a message built from it named no path at
 * all. The query string is left out. A bare POST to /api itself is not matched by '/api/*path' and
 * still reaches the views router; only paths below /api are this handler's.
 */
function apiNotFound(req, res) {
  const requested = req.originalUrl.split('?')[0];
  res.status(404).json({
    error: 'Not Found',
    message: `Endpoint ${req.method} ${requested} not found`,
    availableEndpoints: '/api',
  });
}

module.exports = { apiNotFound };

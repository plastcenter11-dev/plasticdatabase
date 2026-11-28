'use strict';

// Express 4 ignores the promise an async route returns: a failure outside the route's own try (opening the
// transaction while the database is down, say) was never answered, so the screen waited for ever. This hands such
// a failure to the app's last error handler, as Express 5 does by itself.

const Layer = require('express/lib/router/layer');

Layer.prototype.handle_request = function handleRequest(req, res, next) {
  const handle = this.handle;
  if (handle.length > 3) return next();   // an error handler: not for a normal request
  try {
    const result = handle(req, res, next);
    if (result && typeof result.catch === 'function') result.catch((err) => next(err || new Error('Request failed')));
  } catch (err) {
    next(err);
  }
};

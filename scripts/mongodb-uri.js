'use strict';
const { ConnectionString } = require('mongodb-connection-string-url');

class DatabaseUriError extends Error {}

function requireNamedDatabase(uri) {
  // Check the raw path before URL normalization can collapse multiple segments.
  if (typeof uri === 'string' && /^mongodb(?:\+srv)?:\/\/[^/?#\s]+\/[^/?#\s]+(?:\?[^#]*)?$/.test(uri)) {
    try {
      const parsed = new ConnectionString(uri);
      const name = decodeURIComponent(parsed.pathname.slice(1));
      if (name && !/[\s/\\."$]/.test(name) && !name.includes('\0') && !parsed.searchParams.has('dbName')) return uri;
    } catch {
      // Parser errors can include parts of the supplied URI.
    }
  }
  throw new DatabaseUriError('Set MONGODB_URI with one explicit database name in the path');
}

module.exports = { DatabaseUriError, requireNamedDatabase };

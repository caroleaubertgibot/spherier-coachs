'use strict';
const { destinationOrigins } = require('./runtime');
const quote = value => "'" + value.replaceAll("'", "''") + "'";

// Run after the source identity check in the same transaction. Existing routes
// must all fit the explicit allowlist, otherwise the entire change rolls back.
function destinationConstraint(config) {
  const origins = destinationOrigins(config);
  return `\nalter table public.member_routes drop constraint if exists member_routes_destination_origin_check;\nalter table public.member_routes add constraint member_routes_destination_origin_check check(destination_origin in (${origins.map(quote).join(',')}));\n`;
}
function browserDestinations(config) {
  return 'window.SpherierTransferDestinations=' + JSON.stringify(destinationOrigins(config)) + ';\n';
}
module.exports = { destinationConstraint, browserDestinations };

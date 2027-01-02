// What a code review looks at. `look` tells Claude what counts as a problem, and when the topic does not apply.
export const GROUPS = { data: 'Database', access: 'Access and security', failure: 'When something goes wrong', upkeep: 'Upkeep and speed' };

const t = (group, id, title, look) => ({ id, group, title, look });
export const TOPICS = [
  t('data', 'indexes', 'Database indexes', 'Columns used to filter, join or sort that have no index. Primary keys and unique columns already have one. Small fixed tables do not need one.'),
  t('data', 'n-plus-one', 'N+1 queries', 'A query inside a loop over the rows of another query, including lazy loading by an ORM.'),
  t('data', 'transactions', 'Atomic transactions', 'Several writes that belong together but can be saved halfway, or a commit before the last of them.'),
  t('data', 'locking', 'Database locking', 'A value that is read, changed in code and written back without a lock, a version check or a single conditional update.'),
  t('data', 'race-conditions', 'Race conditions', 'Two requests at the same moment that can both pass a check, such as stock, balance, a unique name or a single-use code.'),
  t('data', 'strict-schema', 'Strict database schema', 'Missing foreign keys, NOT NULL, UNIQUE or CHECK rules, or money stored as a floating-point number.'),
  t('data', 'migrations', 'Reversible migrations', 'Database changes made by hand or on startup, or migrations that cannot be undone. Does not apply without a database.'),
  t('data', 'connection-pooling', 'Connection pooling', 'A new database connection for each request, or connections that are never closed. A local SQLite file needs no pool.'),
  t('data', 'pagination', 'Pagination', 'A list that grows with use and is returned whole, with no page or cursor.'),
  t('data', 'query-limits', 'Query limits', 'A query with no upper limit on rows, or a page size that the caller can set as high as they like.'),

  t('access', 'record-access', "Access to other people's records (BOLA/IDOR)", 'A record is found by an ID from the request without checking that it belongs to the person asking.'),
  t('access', 'row-level-security', 'Row-level security', 'The browser or several customers use the same database directly, and it has no row rules, or rules that allow everything. Does not apply if only the server reaches the database and it checks access itself, or if the database has no such feature.'),
  t('access', 'token-storage', 'Session and token storage', 'Login tokens kept in localStorage, in cookies without HttpOnly and Secure, or unhashed in the database.'),
  t('access', 'token-revocation', 'Token refresh and revocation', 'Logins that never end, or that stay valid after signing out or changing the password.'),
  t('access', 'role-checks', 'Role checks on the server', 'Admin or staff actions that any signed-in user can call, or roles that only the frontend checks.'),
  t('access', 'rate-limiting', 'Rate limiting', 'No limit on sign-in, sign-up, password reset, or calls that cost money. If a proxy could do it, answer cannot-tell.'),
  t('access', 'input-validation', 'Input validation on the server', 'Input used without checking type, size or range, or put into SQL, HTML, a file path or a command unsafely.'),
  t('access', 'webhook-signatures', 'Webhook signatures', 'Messages from another service, such as payments, accepted without checking their signature on the raw body. Does not apply without webhooks.'),
  t('access', 'cors', 'CORS rules', 'Any origin allowed together with credentials, or the origin of the request copied back unchecked.'),
  t('access', 'secrets-in-code', 'Secrets in the code', 'Keys or passwords written in the code, used as a fallback value, or sent to the browser. Never repeat the value.'),
  t('access', 'csrf', 'CSRF protection', 'Changes accepted with only a cookie as proof, without SameSite or a CSRF token. Does not apply if sign-in uses a header and no cookie.'),
  t('access', 'security-headers', 'Security headers', 'Pages served without headers such as Content-Security-Policy. If a proxy or host could add them, answer cannot-tell.'),
  t('access', 'audit-trail', 'Audit trail', 'Deletions, refunds, role changes or admin actions that leave no record of who did them and when.'),

  t('failure', 'error-handling', 'Error handling', 'Errors that are swallowed, show internal details to the visitor, or crash on a missing record. A reply from another service that is never checked.'),
  t('failure', 'timeouts', 'Time limits on calls', 'Calls to other services without a time limit, where the library has none of its own.'),
  t('failure', 'retries', 'Retries with growing waits', 'Calls that matter and are never retried, retried without waiting longer each time, or retried when repeating them does harm.'),
  t('failure', 'idempotency', 'Idempotency keys', 'A payment, order or message that happens twice if the same request or webhook arrives twice.'),
  t('failure', 'graceful-degradation', 'Working when a service is down', 'One service that is down stops parts of the app that do not need it, or leaves half-finished data.'),
  t('failure', 'error-monitoring', 'Error monitoring', 'Nothing tells the owner about errors. If the host could do it, answer cannot-tell.'),

  t('upkeep', 'structured-logging', 'Useful logs', 'Important actions and errors that are not logged, logs without context, or logs that contain passwords or personal data.'),
  t('upkeep', 'automated-tests', 'Automated tests', 'No tests for sign-in, access rules, payments or the main feature.'),
  t('upkeep', 'modular-structure', 'Clear structure', 'The same rule copied in several places, or one large file that mixes pages, rules and database work. A small app in a few files is fine.'),
  t('upkeep', 'caching', 'Caching', 'Slow work repeated for the same answer where it clearly matters. Does not apply if nothing shows a need.'),
  t('upkeep', 'cache-invalidation', 'Cache invalidation', "Cached data that stays old after a change, or one user's data cached for another. Does not apply without a cache."),
];

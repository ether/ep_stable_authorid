'use strict';

let logger = {};
for (const level of ['debug', 'info', 'warn', 'error']) {
  logger[level] = console[level].bind(console, 'ep_stable_authorid:');
}
let exclude = null;

// Etherpad core's welcome page has a "transfer session to another device" UI
// (the gear button that opens the settings dialog). It only works when the
// browser's author token cookie is mapped to an author, which never happens for
// the users this plugin maps by username, so the feature can only ever show an
// error for them. Hide it for those users. The elements are hidden with CSS
// rather than removed from the DOM because core's welcome.ts queries them and
// attaches listeners when the page loads. This string is constant: no
// request-derived value is ever emitted here.
const HIDE_SESSION_TRANSFER_STYLE =
  '<style>.settings-button,#settings-dialog{display:none}</style>';

// Returns true when the given user is looked up by username instead of by the
// author token cookie. Used by both the getAuthorId hook and the
// eejsBlock_indexCustomStyles hook below so that the two cannot drift apart.
const isUsernameMappedUser = (user) => {
  if (exclude == null) return false;
  const {username} = user || {};
  // If the user has not authenticated, or has "authenticated" as a guest user, do the default
  // behavior (try another getAuthorId hook function if any, falling through to using the token as
  // the database key).
  return Boolean(username) && !exclude.includes(username);
};

exports.getAuthorId = async (hookName, ctx) => {
  if (!isUsernameMappedUser(ctx.user)) return;
  // The user is authenticated and has a username. Give the user a stable author ID so that they
  // appear to be the same author even after clearing cookies or accessing the pad from another
  // device. Note that this string is guaranteed to never have the form of a valid token; without
  // that guarantee an unauthenticated user might be able to impersonate an authenticated user.
  ctx.dbKey = `username=${ctx.user.username}`;
  // Return a falsy but non-undefined value to stop Etherpad from calling any more getAuthorId hook
  // functions and look up the author ID using the username-derived database key set above.
  return '';
};

// Hides the welcome page's session-transfer UI for users this plugin maps by
// username. Registered on the eejsBlock_indexCustomStyles block of core's
// index.html template. Must never throw: core calls this synchronously while
// rendering the welcome page.
exports.eejsBlock_indexCustomStyles = (hookName, args) => {
  try {
    const renderContext = args && args.renderContext;
    const req = renderContext && renderContext.req;
    const user = req && req.session && req.session.user;
    if (!isUsernameMappedUser(user)) return;
    if (typeof args.content !== 'string') return;
    args.content += HIDE_SESSION_TRANSFER_STYLE;
  } catch (err) {
    logger.warn('failed to hide the session-transfer UI:', err);
  }
};

exports.init_ep_stable_authorid = async (hookName, {logger: l}) => {
  if (l != null) logger = l;
};

exports.loadSettings = async (hookName, {settings}) => {
  exclude = null;
  if (!settings.requireAuthentication) {
    logger.warn('disabled because requireAuthentication is false');
    return;
  }
  const s = settings.ep_stable_authorid || {};
  // admin is included in the default exclude list because Etherpad only allows a single connection
  // per author ID at a time, and ideally admins aren't kicked out. Also, admin is a role account,
  // not a specific person, so multiple people could be using the admin account.
  if (s.exclude == null) s.exclude = ['admin', 'guest'];
  if (!Array.isArray(s.exclude)) {
    throw new Error('settings.ep_stable_authorid.exclude is not an array');
  }
  exclude = s.exclude;
  logger.info('configured:', s);
};

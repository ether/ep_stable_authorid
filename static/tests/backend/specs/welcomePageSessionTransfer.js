'use strict';

/* Regression tests for hiding the welcome page's session transfer UI from users
 * this plugin maps by username (ether/ep_stable_authorid#106).
 *
 * These tests are written against plain CommonJS JavaScript and avoid anything
 * specific to Etherpad 3.x so that they also pass against older cores that have
 * the welcome page's eejs blocks but different markup. */

const assert = require('assert').strict;
const common = require('ep_etherpad-lite/tests/backend/common');
const plugins = require('ep_etherpad-lite/static/js/pluginfw/plugin_defs');
const settings = require('ep_etherpad-lite/node/utils/Settings');
// Required by relative path so that the specs work whether or not the plugin is
// installed into the core's node_modules.
const plugin = require('../../../../index.js');

const PLUGIN_NAME = 'ep_stable_authorid';

// Duplicated from index.js on purpose: the test must not import the constant
// from the implementation, so a change to the emitted markup has to be made
// here as well.
const HIDE_STYLE = '<style>.settings-button,#settings-dialog{display:none}</style>';

const HOOK_NAMES = [
  'getAuthorId',
  'init_ep_stable_authorid',
  'loadSettings',
  'eejsBlock_indexCustomStyles',
];

const SETTING_NAMES = [
  'requireAuthentication', 'requireAuthorization', 'users', 'ep_stable_authorid',
];

let agent = null;
// hookName -> hook function of the copy of the plugin under test.
let pluginHooks = null;
// Entries this spec added to the global hook registry, so they can be removed again.
let addedEntries = [];

const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1;

// Returns the hook functions of the copy of this plugin that core loaded, if any.
const findLoadedHooks = () => {
  const found = {};
  for (const [hookName, hookList] of Object.entries(plugins.hooks)) {
    for (const hook of hookList || []) {
      if (hook != null && hook.part != null && hook.part.plugin === PLUGIN_NAME) {
        found[hookName] = hook.hook_fn;
      }
    }
  }
  return found;
};

// Registers the copy of the plugin required above, the way core's specs register
// fake plugins. Used when the plugin is not installed into the core.
const registerLocalHooks = () => {
  const found = {};
  for (const hookName of HOOK_NAMES) {
    const hookFn = plugin[hookName];
    if (typeof hookFn !== 'function') continue;
    found[hookName] = hookFn;
    /* eslint-disable camelcase */
    const entry = {
      hook_name: hookName,
      hook_fn: hookFn,
      hook_fn_name: `${PLUGIN_NAME}/${hookName}`,
      part: {plugin: PLUGIN_NAME},
    };
    /* eslint-enable camelcase */
    plugins.hooks[hookName] = (plugins.hooks[hookName] || []).concat([entry]);
    addedEntries.push({hookName, entry});
  }
  return found;
};

const removeLocalHooks = () => {
  for (const {hookName, entry} of addedEntries) {
    const hookList = plugins.hooks[hookName];
    if (Array.isArray(hookList)) {
      plugins.hooks[hookName] = hookList.filter((hook) => hook !== entry);
    }
  }
  addedEntries = [];
};

// Saves and restores global settings so that other plugins' specs, which run in
// the same process, are unaffected.
const backupSettings = (names) => {
  const backups = {};
  for (const name of names) backups[name] = {present: name in settings, value: settings[name]};
  return backups;
};

const restoreSettings = (backups) => {
  for (const [name, backup] of Object.entries(backups)) {
    if (backup.present) {
      settings[name] = backup.value;
    } else {
      delete settings[name];
    }
  }
};

// Restores the global settings and then re-runs the plugin's loadSettings hook, so
// that the plugin's cached state matches the restored settings. Without the second
// step the plugin would keep the state of the settings this spec used, which other
// plugins' specs running in the same process would then see.
const restoreSettingsAndReloadPlugin = async (backups) => {
  restoreSettings(backups);
  await pluginHooks.loadSettings('loadSettings', {settings});
};

// Calls the style hook the way core's eejs does and returns the resulting content.
const callStyleHook = (renderContext, content = 'existing content') => {
  const args = {content, renderContext};
  pluginHooks.eejsBlock_indexCustomStyles('eejsBlock_indexCustomStyles', args);
  return args.content;
};

describe(__filename, function () {
  this.timeout(60000);

  before(async function () {
    agent = await common.init();
    pluginHooks = findLoadedHooks();
    if (pluginHooks.getAuthorId == null) pluginHooks = registerLocalHooks();
  });

  after(async function () {
    removeLocalHooks();
  });

  describe('eejsBlock_indexCustomStyles', function () {
    let backups = null;

    beforeEach(async function () {
      backups = backupSettings(SETTING_NAMES);
      settings.requireAuthentication = true;
      settings.ep_stable_authorid = {exclude: ['admin', 'guest']};
      await pluginHooks.loadSettings('loadSettings', {settings});
    });

    afterEach(async function () {
      await restoreSettingsAndReloadPlugin(backups);
    });

    it('appends the hiding style once for a username-mapped user', async function () {
      const content = callStyleHook({req: {session: {user: {username: 'alice'}}}}, 'BEFORE');
      assert.strictEqual(content, `BEFORE${HIDE_STYLE}`);
      assert.strictEqual(countOccurrences(content, HIDE_STYLE), 1);
    });

    it('does nothing for an excluded user', async function () {
      const ctx = {req: {session: {user: {username: 'admin'}}}};
      assert.strictEqual(callStyleHook(ctx), 'existing content');
    });

    it('does nothing for a user without a username', async function () {
      assert.strictEqual(callStyleHook({req: {session: {user: {}}}}), 'existing content');
    });

    it('does nothing when the request has no session', async function () {
      assert.strictEqual(callStyleHook({req: {}}), 'existing content');
    });

    it('does nothing when the session has no user', async function () {
      assert.strictEqual(callStyleHook({req: {session: {}}}), 'existing content');
    });

    it('does nothing when the render context has no request', async function () {
      assert.strictEqual(callStyleHook({}), 'existing content');
    });

    it('does nothing when there is no render context', async function () {
      assert.strictEqual(callStyleHook(undefined), 'existing content');
    });

    it('does nothing when the plugin is disabled', async function () {
      settings.requireAuthentication = false;
      await pluginHooks.loadSettings('loadSettings', {settings});
      assert.strictEqual(
          callStyleHook({req: {session: {user: {username: 'alice'}}}}), 'existing content');
    });

    it('emits constant markup that never contains the username', async function () {
      const username = 'evil<name"></style><script>alert(1)</script>';
      const content = callStyleHook({req: {session: {user: {username}}}});
      assert.ok(!content.includes(username));
      assert.ok(!content.includes('<script'));
      assert.strictEqual(countOccurrences(content, HIDE_STYLE), 1);
      assert.strictEqual(content, `existing content${HIDE_STYLE}`);
    });
  });

  describe('getAuthorId', function () {
    let backups = null;

    beforeEach(async function () {
      backups = backupSettings(SETTING_NAMES);
      settings.requireAuthentication = true;
      settings.ep_stable_authorid = {exclude: ['admin', 'guest']};
      await pluginHooks.loadSettings('loadSettings', {settings});
    });

    afterEach(async function () {
      await restoreSettingsAndReloadPlugin(backups);
    });

    it('looks a mapped user up by username', async function () {
      const ctx = {user: {username: 'alice'}};
      assert.strictEqual(await pluginHooks.getAuthorId('getAuthorId', ctx), '');
      assert.strictEqual(ctx.dbKey, 'username=alice');
    });

    it('leaves an excluded user alone', async function () {
      const ctx = {user: {username: 'admin'}};
      assert.strictEqual(await pluginHooks.getAuthorId('getAuthorId', ctx), undefined);
      assert.ok(!('dbKey' in ctx));
    });

    it('leaves a user without a username alone', async function () {
      const ctx = {user: {}};
      assert.strictEqual(await pluginHooks.getAuthorId('getAuthorId', ctx), undefined);
      assert.ok(!('dbKey' in ctx));
    });

    it('leaves an unauthenticated request alone', async function () {
      const ctx = {};
      assert.strictEqual(await pluginHooks.getAuthorId('getAuthorId', ctx), undefined);
      assert.ok(!('dbKey' in ctx));
    });
  });

  describe('GET /', function () {
    let backups = null;

    before(async function () {
      backups = backupSettings(SETTING_NAMES);
      settings.requireAuthentication = true;
      settings.requireAuthorization = false;
      settings.users = {
        alice: {password: 'alice-password'},
        // eslint-disable-next-line camelcase
        admin: {password: 'admin-password', is_admin: true},
      };
      settings.ep_stable_authorid = {exclude: ['admin', 'guest']};
      await pluginHooks.loadSettings('loadSettings', {settings});
    });

    after(async function () {
      await restoreSettingsAndReloadPlugin(backups);
    });

    it('hides the session transfer UI for a username-mapped user', async function () {
      const res = await agent.get('/').auth('alice', 'alice-password').expect(200);
      assert.ok(res.text.includes(HIDE_STYLE));
      assert.strictEqual(countOccurrences(res.text, HIDE_STYLE), 1);
    });

    it('keeps the session transfer UI for an excluded user', async function () {
      const res = await agent.get('/').auth('admin', 'admin-password').expect(200);
      assert.ok(!res.text.includes(HIDE_STYLE));
    });
  });
});

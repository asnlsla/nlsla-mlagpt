const assert = require('node:assert/strict');
const { checkToolRolePermission } = require('@librechat/api');
const { PermissionTypes } = require('librechat-data-provider');

async function main() {
  assert.equal(typeof checkToolRolePermission, 'function');

  const user = { id: 'synthetic-user', role: 'USER' };
  const getRoleByName = async () => ({
    name: 'USER',
    permissions: { WEB_SEARCH: { USE: true } },
  });

  async function allowed(mode) {
    const req = { user };
    if (mode) req[Symbol.for('nlsgpt.conversationMode')] = mode;
    return checkToolRolePermission({
      req, user,
      permissionType: PermissionTypes.WEB_SEARCH,
      getRoleByName,
    });
  }

  assert.equal(await allowed('private-chat'), false);
  assert.equal(await allowed(undefined), false);
  assert.equal(await allowed('web-research'), true);
  console.log('PASS: Web Search granted only to Web Research');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

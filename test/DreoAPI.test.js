const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const axios = require('axios');
const DreoAPI = require('../dist/DreoAPI').default;

const email = 'user@example.com';
const password = 'example-password';
const token = 'example-access-token';

function createAPI(logs) {
  return new DreoAPI({
    config: { options: { email, password } },
    log: { error: (...args) => logs.push(args) },
  });
}

const failures = [
  ['DNS failure', 'getaddrinfo ENOTFOUND api.example.com', 'ENOTFOUND'],
  ['HTTP error', 'Request failed with status code 401', 'ERR_BAD_REQUEST', 401],
  ['timeout', 'timeout of 1000ms exceeded', 'ECONNABORTED'],
];

for (const [method, prefix] of [
  ['authenticate', 'error retrieving token:'],
  ['getDevices', 'error retrieving device list:'],
  ['getState', 'error retrieving device state:'],
]) {
  for (const [failure, message, code, status] of failures) {
    test(`${method} logs only diagnostics for ${failure}`, async (t) => {
      const logs = [];
      const api = createAPI(logs);
      const originalAdapter = axios.defaults.adapter;
      t.after(() => { axios.defaults.adapter = originalAdapter; });

      let login;
      axios.defaults.adapter = async (config) => {
        login = JSON.parse(config.data);
        return { data: { data: { access_token: token } } };
      };
      await api.authenticate();

      axios.defaults.adapter = async (config) => {
        const credentials = { ...login, authorization: `Bearer ${token}` };
        // Retain sensitive data in the same places Axios can retain it on real failures.
        const response = status === undefined ? undefined : { status, data: credentials };
        throw new axios.AxiosError(message, code, config, { credentials }, response);
      };

      assert.equal(await api[method]('example-serial'), undefined);
      assert.deepEqual(logs, [[prefix, { message, code, status }]]);
      const output = inspect(logs, { depth: null });
      for (const secret of [email, login.password, token, login.client_secret]) {
        assert.ok(secret);
        assert.equal(output.includes(secret), false);
      }
    });
  }
}

test('authenticate preserves the rejection reason and code while redacting echoed credentials', async (t) => {
  const logs = [];
  t.mock.method(axios, 'post', async (_url, credentials) => ({
    data: {
      code: `LOGIN_DENIED ${credentials.client_secret}`,
      msg: `Account locked: ${credentials.email} ${email} ${credentials.password} ${credentials.client_secret} ${password}`,
    },
  }));
  assert.equal(await createAPI(logs).authenticate(), undefined);
  assert.deepEqual(logs, [['error retrieving token:', {
    message: 'Account locked: [redacted] [redacted] [redacted] [redacted] [redacted]',
    code: 'LOGIN_DENIED [redacted]',
  }]]);
});

for (const msg of [undefined, { email }]) {
  test(`authenticate falls back to a safe message when msg is ${typeof msg}`, async (t) => {
    const logs = [];
    t.mock.method(axios, 'post', async () => ({ data: { code: 401, msg } }));
    assert.equal(await createAPI(logs).authenticate(), undefined);
    assert.deepEqual(logs, [['error retrieving token:', {
      message: 'Authentication response did not contain an access token',
      code: 401,
    }]]);
  });
}

test('non-Axios errors and non-Error rejections produce safe summaries', async (t) => {
  const logs = [];
  const error = Object.assign(new Error('Unexpected response'), { authorization: token });
  const get = t.mock.method(axios, 'get', async () => { throw error; });
  const api = createAPI(logs);
  assert.equal(await api.getDevices(), undefined);

  get.mock.mockImplementation(async () => { throw token; });
  assert.equal(await api.getState('example-serial'), undefined);
  assert.deepEqual(logs, [
    ['error retrieving device list:', { message: 'Unexpected response' }],
    ['error retrieving device state:', { message: 'Unknown error' }],
  ]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { Server } from 'socket.io';

import { Client, Events, Gateway, Routes, version } from '../src/index.js';

/** A minimal gateway: `onSocket` runs per connection, `auth` may reject the handshake. */
async function fakeGateway(t, { auth, onSocket }) {
  const http = createServer();
  const io = new Server(http, { path: '/gateway' });
  if (auth) io.use(auth);
  io.on('connection', onSocket);
  await new Promise((resolve) => http.listen(0, resolve));
  t.after(() => io.close());
  return `http://localhost:${http.address().port}`;
}

const gatewayFor = (t, url, extra = {}) => {
  const gateway = new Gateway({
    url,
    getToken: () => 'token',
    refresh: async () => null,
    onDispatch: () => {},
    reconnectDelayMs: 10,
    ws: { transports: ['websocket'] },
    ...extra,
  });
  t.after(() => gateway.disconnect());
  return gateway;
};

test('exported version matches package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  assert.equal(version, pkg.version);
});

test('routes encode ids and reject dot segments', () => {
  assert.equal(Routes.invite('../users/me?x'), '/invites/..%2Fusers%2Fme%3Fx');
  assert.equal(Routes.roomPin('a/b', 'c#'), '/rooms/a%2Fb/messages/c%23/pin');
  for (const bad of ['', '.', '..', undefined]) assert.throws(() => Routes.house(bad), TypeError);
});

test('tokens do not show up when the client is logged', () => {
  const client = new Client({ token: 'secret-option' });
  client.rest.setToken('secret-token').setRefreshToken('secret-cookie');
  assert.doesNotMatch(inspect(client, { depth: 4 }), /secret-/);
});

test('reconnects after the server drops the socket', async (t) => {
  let connections = 0;
  const url = await fakeGateway(t, {
    onSocket: (socket) => {
      connections++;
      if (connections < 3) socket.disconnect(true);
      else socket.emit('ready', {});
    },
  });
  await new Promise((resolve) => {
    gatewayFor(t, url, { onDispatch: (event) => event === 'ready' && resolve() }).connect();
  });
  assert.equal(connections, 3);
});

test('stops retrying once the token is revoked', async (t) => {
  let attempts = 0;
  const url = await fakeGateway(t, {
    auth: (_socket, next) => {
      attempts++;
      next(new Error('This token has been revoked'));
    },
    onSocket: () => {},
  });
  const error = await new Promise((resolve) => {
    gatewayFor(t, url, { onError: resolve }).connect();
  });
  assert.equal(error.code, 'auth');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(attempts, 1);
});

test('retries a handshake rejected for a server-side failure', async (t) => {
  let attempts = 0;
  const url = await fakeGateway(t, {
    auth: (_socket, next) => next(++attempts < 3 ? new Error('Server error') : undefined),
    onSocket: () => {},
  });
  await new Promise((resolve) => gatewayFor(t, url, { onConnect: resolve }).connect());
  assert.equal(attempts, 3);
});

test('a rate-limited send is retried with the same nonce and rejections reach error', async (t) => {
  const nonces = [];
  const url = await fakeGateway(t, {
    onSocket: (socket) =>
      socket.on('message:send', (body, ack) => {
        nonces.push(body.clientNonce);
        if (nonces.length === 1) return ack({ ok: false, code: 'rate_limit', error: 'slow' });
        ack({ ok: true, message: { id: 'm1', roomId: 'r1', content: body.content, encrypted: false } });
      }),
  });
  const client = new Client({ gateway: url, ws: { transports: ['websocket'] } });
  t.after(() => client.destroy());
  await new Promise((resolve) => {
    client.gateway.onConnect = resolve;
    client.gateway.connect();
  });

  const message = await client._sendMessage({ roomId: 'r1' }, 'hi');
  assert.equal(message.encrypted, false);
  assert.equal(nonces.length, 2);
  assert.equal(nonces[0], nonces[1]);

  client.on(Events.MessageCreate, async () => {
    throw new Error('listener failed');
  });
  const error = new Promise((resolve) => client.once(Events.Error, resolve));
  client.emit(Events.MessageCreate, message);
  assert.equal((await error).message, 'listener failed');
});

test('message cache is bounded and kicked Houses are dropped', async (t) => {
  const client = new Client({ messageCacheLimit: 2, autoSubscribeRooms: false });
  t.after(() => client.destroy());
  const house = client.houses._add({ id: 'h1', name: 'h', rooms: [{ id: 'r1', type: 'text' }] });
  for (const id of ['a', 'b', 'c']) client._cacheMessage({ id, roomId: 'r1' });
  assert.deepEqual(house.rooms.cache.get('r1').messages.cache.keyArray(), ['b', 'c']);

  client.gateway.onDispatch('house:kicked', { houseId: 'h1' });
  assert.equal(client.houses.cache.size, 0);
  assert.equal(client.channels.cache.size, 0);
});

test('creating and resetting a token sends the password and code', async (t) => {
  const seen = [];
  const http = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.push([req.url, body ? JSON.parse(body) : null]);
      res.setHeader('content-type', 'application/json');
      const twoFactor = { twoFactorRequired: true, pendingToken: 'pending' };
      res.end(JSON.stringify(req.url.endsWith('/login') ? twoFactor : { accessToken: 'access', token: 'minted' }));
    });
  });
  await new Promise((resolve) => http.listen(0, resolve));
  t.after(() => http.close());
  const rest = `http://localhost:${http.address().port}`;

  const credentials = { password: 'pw', code: '123456' };
  assert.equal(await Client.requestToken({ handle: 'me', ...credentials, rest }), 'minted');
  assert.deepEqual(seen.at(-1), ['/v1/auth/tokens', credentials]);

  const client = new Client({ rest });
  await assert.rejects(client.resetToken(), /requires \{ password \}/);
  assert.equal(await client.resetToken(credentials), 'minted');
  assert.deepEqual(seen.at(-1), ['/v1/auth/tokens/reset', credentials]);
  assert.equal(client.token, 'minted');
});

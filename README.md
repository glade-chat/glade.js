<div align="center">

# glade.js 🌿

A powerful, fully-typed Node.js library for the [Glade](https://glade.chat) API and real-time gateway.

[![npm version](https://img.shields.io/npm/v/@glade-chat/glade.js.svg?maxAge=3600)](https://www.npmjs.com/package/@glade-chat/glade.js)
[![npm downloads](https://img.shields.io/npm/dt/@glade-chat/glade.js.svg?maxAge=3600)](https://www.npmjs.com/package/@glade-chat/glade.js)
[![license](https://img.shields.io/npm/l/@glade-chat/glade.js.svg?maxAge=3600)](./LICENSE)

</div>

## About

glade.js is an object-oriented library that makes it easy to interact with Glade - Houses,
Rooms, Messages, Members, Roles, DMs, friends, presence, and voice - over REST and the
real-time gateway.

- Object-oriented
- Cache-backed and event-driven
- Handles login and token refresh for you

## Installation

**Node.js 18.17 or newer is required.**

```bash
npm install @glade-chat/glade.js
```

## Example usage

```js
import { Client, Events } from '@glade-chat/glade.js';

const client = new Client();

client.on(Events.Ready, () => {
  console.log(`Logged in as @${client.user.handle}`);
});

client.on(Events.MessageCreate, (message) => {
  if (message.encrypted) return; // end-to-end encrypted, bots cannot read it
  if (message.content === '!ping') return message.reply('Pong! 🌿');
});

client.on(Events.Error, (error) => {
  console.error(error);
  if (error.code === 'auth') process.exit(1); // token revoked or invalid
});

client.login(process.env.GLADE_TOKEN);
```

## Good to know

- **Encryption.** Messages from users are end-to-end encrypted: `message.encrypted` is `true` and
  `message.content` is ciphertext. Bots send plaintext, up to 4000 characters.
- **Tokens.** `Client.requestToken({ handle, password, code })` creates an account token and
  `client.resetToken({ password, code })` replaces it. `code` is only needed with two-factor enabled. A bot's token is
  reset in the developer portal.
- **Rate limit.** 5 messages per 5 seconds. Sends that are rate limited, time out or hit a server error are retried with
  the same nonce (`sendRetries`, default 3), so they are not posted twice.
- **Reconnects.** The client reconnects with backoff and reloads Houses, rooms and DMs. Messages sent
  while it was away are not replayed. An `error` with code `auth` means the token is dead.
- **Errors.** A rejected `async` listener is delivered to the `error` event.
- **Caching.** The newest 200 messages per channel are kept (`messageCacheLimit`).

## License

[MIT](./LICENSE)

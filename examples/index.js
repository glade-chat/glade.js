/**
 * Example glade.js bot.
 *
 * Replies "Pong! 🌿" to `!ping`, and echoes `!say <text>`.
 */
import { Client, Events } from '@glade-chat/glade.js';

const client = new Client();

client.on(Events.Ready, () => {
  console.log(`🌿 Logged in as @${client.user.handle} — in ${client.houses.cache.size} house(s)`);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.authorId === client.user.id || message.author?.bot) return; // never answer bots
  if (message.encrypted) return; // end-to-end encrypted, bots cannot read it

  if (message.content === '!ping') {
    await message.reply('Pong! 🌿');
  } else if (message.content.startsWith('!say ')) {
    await message.reply(message.content.slice('!say '.length));
  }
});

client.on(Events.Error, (err) => {
  console.error('Client error:', err);
  if (err.code === 'auth') process.exit(1); // token revoked or invalid
});

client.login(process.env.GLADE_TOKEN);

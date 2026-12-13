import { Client, type GatewayIntentBits } from 'discord.js';

export function createClient(intents: GatewayIntentBits[]): Client {
  return new Client({ intents });
}

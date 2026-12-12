import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { chromium } from 'playwright-core';
import { resolveBotProfileDir } from '../src/meetDriver.js';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const defaultProfilesDir = path.resolve(new URL('..', import.meta.url).pathname, '.bot-profiles');
const baseDir = process.env.BOT_PROFILES_DIR || defaultProfilesDir;
const profileKey = process.argv[2] || 'default';
const profileDir = resolveBotProfileDir(baseDir, profileKey);

fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
fs.chmodSync(profileDir, 0o700);

console.log('Opening Chromium for one-time bot Google sign-in...');
console.log('Use a DEDICATED THROWAWAY Google account (never your primary personal/work account).');
console.log('Sign in, then close the browser window to save the session.');

const ctx = await chromium.launchPersistentContext(profileDir, {
  headless: false,
  executablePath: process.env.BOT_BROWSER_EXECUTABLE_PATH || undefined,
  args: ['--disable-blink-features=AutomationControlled', '--no-sandbox']
});

const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto('https://accounts.google.com/ServiceLogin?continue=https://meet.google.com/', {
  waitUntil: 'domcontentloaded'
});

await new Promise<void>((resolve) => {
  ctx.on('close', () => resolve());
});

console.log('Bot profile saved. You can now send the bot to Google Meet.');

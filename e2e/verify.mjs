// Assertions over the files written to the destination folder.
import assert from 'node:assert/strict';

const EXPECTED_TITLES = ['Paella recipe', 'Trip to Japan'];
const EXPECTED_SLUGS = ['2026-12-20_paella-recipe', '2026-12-19_trip-to-japan'];

export function verifyDisk(files, dirs, source) {
  const paths = Object.keys(files).sort();
  console.log(`[verify:${source}] files:`, JSON.stringify(paths));
  console.log(`[verify:${source}] dirs:`, JSON.stringify(dirs));

  for (const required of ['README.md', 'profile.json', 'settings.json', 'registry.json']) {
    assert.ok(paths.includes(required), `${source}: missing ${required}`);
  }
  assert.ok(dirs.includes('backups'), `${source}: missing backups/ directory`);
  assert.ok(dirs.includes('chats'), `${source}: missing chats/ directory`);
  assert.equal(paths.filter((p) => p.endsWith('.tmp') || p.includes('.tmp.')).length, 0, 'temp files left behind');
  assert.equal(paths.filter((p) => p.startsWith('chats/') && p.endsWith('/messages.json')).length, 2);

  const readme = files['README.md'];
  assert.ok(readme.includes('InjectContext'), 'README mentions InjectContext');
  assert.ok(readme.includes('0.1.0'), 'README mentions the version');
  assert.ok(readme.includes('64000') && readme.includes('0.30'), 'README documents token defaults');

  const profile = JSON.parse(files['profile.json']);
  assert.deepEqual(profile, {
    schema_version: 1,
    language: 'en',
    user: { name: '', preferences: '' },
  });

  const settings = JSON.parse(files['settings.json']);
  assert.deepEqual(settings, {
    schema_version: 1,
    active: true,
    provider: 'chat.deepseek.com',
    context_max_tokens: 64000,
    reserve_ratio: 0.3,
  });

  const registry = JSON.parse(files['registry.json']);
  assert.equal(registry.schema_version, 1);
  assert.equal(registry.provider, 'chat.deepseek.com');
  assert.ok(!Number.isNaN(Date.parse(registry.updated_at)), 'registry.updated_at is an ISO date');
  assert.deepEqual(registry.chats.map((c) => c.title), EXPECTED_TITLES);
  assert.deepEqual(registry.chats.map((c) => c.slug), EXPECTED_SLUGS);
  assert.deepEqual(registry.chats.map((c) => c.date), ['2026-12-20', '2026-12-19']);
  assert.deepEqual(registry.chats.map((c) => c.messages), [4, 2]);
  for (const chat of registry.chats) {
    assert.match(chat.id, /^dom:[0-9a-f]{16}$/);
    assert.ok(chat.tokens_est > 0, 'tokens_est > 0');
    assert.ok(dirs.includes(`chats/${chat.slug}`), `missing chat dir ${chat.slug}`);
  }

  // Chat 1: Paella recipe (4 messages, thinking blocks must be excluded).
  const paellaSlug = registry.chats[0].slug;
  const paellaRaw = files[`chats/${paellaSlug}/messages.json`];
  const paella = JSON.parse(paellaRaw);
  assert.deepEqual(paella.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.deepEqual(paella.map((m) => m.text), [
    'How do I make paella?',
    'Use bomba rice and saffron.',
    'And for vegans?',
    'Swap seafood for mushrooms and beans.',
  ]);
  assert.ok(!paellaRaw.includes('secret'), 'thinking block leaked into messages.json');
  for (let i = 1; i < paella.length; i += 1) {
    assert.ok(paella[i].create_time > paella[i - 1].create_time, 'timestamps increase');
  }
  for (const message of paella) {
    assert.equal(typeof message.create_time, 'number');
    assert.ok(message.create_time > 1_700_000_000_000, 'timestamps are epoch milliseconds');
  }

  const paellaMeta = JSON.parse(files[`chats/${paellaSlug}/meta.json`]);
  assert.equal(paellaMeta.id, registry.chats[0].id);
  assert.equal(paellaMeta.title, 'Paella recipe');
  assert.equal(paellaMeta.date, '2026-12-20');
  assert.equal(paellaMeta.messages, 4);
  assert.equal(paellaMeta.tokens_est, registry.chats[0].tokens_est);
  assert.ok(!Number.isNaN(Date.parse(paellaMeta.saved_at)), 'meta.saved_at is an ISO date');

  // Chat 2: Trip to Japan (2 messages).
  const japanSlug = registry.chats[1].slug;
  const japanRaw = files[`chats/${japanSlug}/messages.json`];
  const japan = JSON.parse(japanRaw);
  assert.deepEqual(japan.map((m) => m.role), ['user', 'assistant']);
  assert.deepEqual(japan.map((m) => m.text), [
    'Where should I go in Japan?',
    'Start in Kyoto, then take the train to Nara.',
  ]);
  assert.ok(!japanRaw.includes('secret'), 'thinking block leaked into messages.json');
  const japanMeta = JSON.parse(files[`chats/${japanSlug}/meta.json`]);
  assert.equal(japanMeta.title, 'Trip to Japan');
  assert.equal(japanMeta.date, '2026-12-19');
  assert.equal(japanMeta.messages, 2);
  assert.equal(japanMeta.tokens_est, registry.chats[1].tokens_est);

  return {
    slugs: registry.chats.map((c) => c.slug),
    tokens: registry.chats.map((c) => c.tokens_est),
    registryUpdatedAt: registry.updated_at,
  };
}

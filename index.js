// ─────────────────────────────────────────────────────────────────────────────
//  KELPI / DonutSMP — Schematic Library Discord bot
//  discord.js v14 · reads the SAME Firestore the website uses (kelp-1e11a)
//
//  /schematics → posts a plain-text Library panel (bold folder lines + counts)
//                with a category dropdown + Refresh button (no rich embed).
//  Pick a category → list of schematic names (ephemeral, per-user).
//  Pick a name     → deferred, then the preview picture as a real attachment
//                    + a Download button.
//  Download        → fetches the actual .litematic and posts it as a file.
//
//  Categories + counts are read LIVE from the site data, so renames stay in sync.
// ─────────────────────────────────────────────────────────────────────────────

import {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder,
  ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
  AttachmentBuilder, MessageFlags
} from 'discord.js';
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc, collection, getDocs } from 'firebase/firestore';

// ── Firebase (public web config — same project as the website) ───────────────
const firebaseConfig = {
  apiKey:            process.env.FIREBASE_API_KEY            || 'AIzaSyBtm6F0yrIaA05leBSrcTYcvy-JLsngcX8',
  authDomain:        process.env.FIREBASE_AUTH_DOMAIN        || 'kelp-1e11a.firebaseapp.com',
  projectId:         process.env.FIREBASE_PROJECT_ID         || 'kelp-1e11a',
  storageBucket:     process.env.FIREBASE_STORAGE_BUCKET     || 'kelp-1e11a.firebasestorage.app',
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '811304380874',
  appId:             process.env.FIREBASE_APP_ID             || '1:811304380874:web:6d506881584456da7f4733'
};
const fbApp = initializeApp(firebaseConfig);
const fdb = getFirestore(fbApp);

// ── Small in-memory cache so we don't hit Firestore on every click ───────────
const INDEX_TTL = 60_000; // 60s — the Refresh button forces a fresh read
let _indexCache = { at: 0, items: null, categories: null };
const _docCache = new Map(); // id -> { at, data }
const DOC_TTL = 120_000;

const OTHER = 'Other';

// items = lightweight metadata for every schematic: { id, name, cat, tags, ... }
async function loadIndex(force = false) {
  if (!force && _indexCache.items && (Date.now() - _indexCache.at) < INDEX_TTL) {
    return _indexCache;
  }
  let items = null;
  let categories = [];

  // 1) categories from settings/main (the live, editable list)
  try {
    const mainSnap = await getDoc(doc(fdb, 'settings', 'main'));
    if (mainSnap.exists()) categories = mainSnap.data().schematicCategories || [];
  } catch (e) { console.warn('read settings/main failed:', e.message); }

  // 2) the lightweight index (names + cat for ALL schematics, no heavy file data)
  try {
    const idxSnap = await getDoc(doc(fdb, 'settings', 'sch_index'));
    if (idxSnap.exists() && Array.isArray(idxSnap.data().items)) {
      items = idxSnap.data().items;
    }
  } catch (e) { console.warn('read sch_index failed:', e.message); }

  // 3) fallback: derive from the collection if the index is missing
  if (!items) {
    try {
      const snap = await getDocs(collection(fdb, 'schematics'));
      items = snap.docs.map(d => {
        const s = d.data();
        return { id: d.id, name: s.name || '', cat: s.cat || '', tags: s.tags || [], hasImg: !!((s.images && s.images.length) || (s.icon && String(s.icon).startsWith('data:'))) };
      });
    } catch (e) { console.warn('collection fallback failed:', e.message); items = []; }
  }

  _indexCache = { at: Date.now(), items, categories };
  return _indexCache;
}

// Build ordered categories with counts. Uses the settings list first (so order &
// naming match the website), then appends any extra categories found on items.
function categoriesWithCounts({ items, categories }) {
  const counts = new Map();
  for (const it of items) {
    const c = (it.cat && String(it.cat).trim()) ? it.cat : OTHER;
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  const ordered = [];
  const seen = new Set();
  for (const c of (categories || [])) {
    ordered.push({ cat: c, count: counts.get(c) || 0 });
    seen.add(c);
  }
  // extra categories present on items but not in the settings list (incl. "Other")
  for (const [c, n] of counts) {
    if (!seen.has(c)) { ordered.push({ cat: c, count: n }); seen.add(c); }
  }
  return ordered;
}

function schematicsInCategory(items, cat) {
  const wanted = (cat === OTHER)
    ? (it) => !(it.cat && String(it.cat).trim())
    : (it) => it.cat === cat;
  return items.filter(wanted).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

async function loadSchematicDoc(id, force = false) {
  const c = _docCache.get(id);
  if (!force && c && (Date.now() - c.at) < DOC_TTL) return c.data;
  const snap = await getDoc(doc(fdb, 'schematics', id));
  const data = snap.exists() ? { id, ...snap.data() } : null;
  _docCache.set(id, { at: Date.now(), data });
  return data;
}

// data URL (or raw base64) -> { buffer, mime }
function decodeDataUrl(s) {
  if (!s || typeof s !== 'string') return null;
  const m = /^data:([^;]+);base64,(.*)$/s.exec(s);
  try {
    if (m) return { buffer: Buffer.from(m[2], 'base64'), mime: m[1] };
    return { buffer: Buffer.from(s, 'base64'), mime: 'application/octet-stream' };
  } catch { return null; }
}
function extFromMime(mime) {
  if (!mime) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'png';
}

// ── UI builders ──────────────────────────────────────────────────────────────
function libraryContent(rows, total) {
  const lines = rows.map(r => `📁 **${r.cat}** — ${r.count} ${r.count === 1 ? 'schematic' : 'schematics'}`);
  return [
    '📚 **KELPI Schematic Library**',
    'Browse builds by category — pick one from the menu below.',
    '',
    ...(lines.length ? lines : ['*No categories yet.*']),
    '',
    `**${total}** schematic${total === 1 ? '' : 's'} in total`
  ].join('\n');
}

function libraryComponents(rows) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('sch_cat')
    .setPlaceholder('📂 Choose a category…')
    .addOptions(
      (rows.length ? rows : [{ cat: '—', count: 0 }]).slice(0, 25).map(r => ({
        label: r.cat.slice(0, 90),
        description: `${r.count} ${r.count === 1 ? 'schematic' : 'schematics'}`.slice(0, 100),
        value: r.cat.slice(0, 100)
      }))
    )
    .setDisabled(!rows.length);
  const refresh = new ButtonBuilder().setCustomId('sch_refresh').setLabel('🔄 Refresh').setStyle(ButtonStyle.Secondary);
  return [
    new ActionRowBuilder().addComponents(menu),
    new ActionRowBuilder().addComponents(refresh)
  ];
}

function namesComponents(cat, list) {
  const shown = list.slice(0, 25);
  const menu = new StringSelectMenuBuilder()
    .setCustomId('sch_pick')
    .setPlaceholder(list.length ? '📦 Choose a schematic…' : 'No schematics here')
    .addOptions(
      (shown.length ? shown : [{ id: 'none', name: '—' }]).map(s => ({
        label: (s.name || 'Unnamed').slice(0, 90),
        value: String(s.id).slice(0, 100)
      }))
    )
    .setDisabled(!shown.length);
  const back = new ButtonBuilder().setCustomId('sch_back').setLabel('⬅ Categories').setStyle(ButtonStyle.Secondary);
  return [
    new ActionRowBuilder().addComponents(menu),
    new ActionRowBuilder().addComponents(back)
  ];
}

// ── Discord client ───────────────────────────────────────────────────────────
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function registerCommands() {
  const cmd = new SlashCommandBuilder()
    .setName('schematics')
    .setDescription('Browse the KELPI schematic library by category.')
    .toJSON();
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const appId = process.env.DISCORD_CLIENT_ID;
  if (!appId) { console.error('DISCORD_CLIENT_ID is not set — cannot register commands.'); return; }
  try {
    if (process.env.GUILD_ID) {
      await rest.put(Routes.applicationGuildCommands(appId, process.env.GUILD_ID), { body: [cmd] });
      console.log('Registered /schematics to guild', process.env.GUILD_ID, '(instant).');
    } else {
      await rest.put(Routes.applicationCommands(appId), { body: [cmd] });
      console.log('Registered /schematics globally (may take up to ~1h to appear).');
    }
  } catch (e) { console.error('Command registration failed:', e); }
}

client.once('ready', (c) => console.log(`Logged in as ${c.user.tag}`));

client.on('interactionCreate', async (interaction) => {
  try {
    // /schematics — public library panel
    if (interaction.isChatInputCommand() && interaction.commandName === 'schematics') {
      const idx = await loadIndex();
      const rows = categoriesWithCounts(idx);
      const total = idx.items.length;
      await interaction.reply({ content: libraryContent(rows, total), components: libraryComponents(rows) });
      return;
    }

    // 🔄 Refresh — re-read live data and update the panel in place
    if (interaction.isButton() && interaction.customId === 'sch_refresh') {
      const idx = await loadIndex(true);
      const rows = categoriesWithCounts(idx);
      const total = idx.items.length;
      // If this button lives on the public panel, update it; otherwise reply ephemerally.
      if (interaction.message && interaction.message.interaction) {
        await interaction.update({ content: libraryContent(rows, total), components: libraryComponents(rows) });
      } else {
        await interaction.update({ content: libraryContent(rows, total), components: libraryComponents(rows) });
      }
      return;
    }

    // ⬅ Back to categories (ephemeral drilldown)
    if (interaction.isButton() && interaction.customId === 'sch_back') {
      const idx = await loadIndex();
      const rows = categoriesWithCounts(idx);
      const total = idx.items.length;
      await interaction.update({ content: libraryContent(rows, total), components: libraryComponents(rows) });
      return;
    }

    // Category chosen → ephemeral list of names (per-user, keeps the public panel intact)
    if (interaction.isStringSelectMenu() && interaction.customId === 'sch_cat') {
      const cat = interaction.values[0];
      const idx = await loadIndex();
      const list = schematicsInCategory(idx.items, cat);
      const note = list.length > 25 ? `\n*Showing the first 25 of ${list.length} — see the website for the full list.*` : '';
      const content = `📁 **${cat}** — ${list.length} ${list.length === 1 ? 'schematic' : 'schematics'}\nPick one to preview & download.${note}`;
      // If invoked from the public panel, open a private drilldown; if already private, update it.
      if (interaction.message && interaction.message.flags?.has(MessageFlags.Ephemeral)) {
        await interaction.update({ content, components: namesComponents(cat, list) });
      } else {
        await interaction.reply({ content, components: namesComponents(cat, list), flags: MessageFlags.Ephemeral });
      }
      return;
    }

    // Schematic chosen → show the preview picture as a real attachment + Download button
    if (interaction.isStringSelectMenu() && interaction.customId === 'sch_pick') {
      const id = interaction.values[0];
      if (id === 'none') { await interaction.deferUpdate(); return; }
      await interaction.deferUpdate();
      const s = await loadSchematicDoc(id);
      if (!s) { await interaction.editReply({ content: '⚠️ That schematic could not be found anymore.', components: [], files: [] }); return; }

      const imgSrc = (s.images && s.images.length) ? s.images[0]
        : (s.icon && String(s.icon).startsWith('data:')) ? s.icon : null;
      const files = [];
      if (imgSrc) {
        const dec = decodeDataUrl(imgSrc);
        if (dec) files.push(new AttachmentBuilder(dec.buffer, { name: `preview.${extFromMime(dec.mime)}` }));
      }

      const hasFile = !!(s.fileData || (s.versions && s.versions[0] && s.versions[0].fileData));
      const dlBtn = new ButtonBuilder()
        .setCustomId(`sch_dl:${id}`)
        .setLabel('⬇ Download .litematic')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!hasFile);
      const back = new ButtonBuilder().setCustomId('sch_back').setLabel('⬅ Categories').setStyle(ButtonStyle.Secondary);

      const tags = (s.tags && s.tags.length) ? `\n🏷️ ${s.tags.join(', ')}` : '';
      const desc = s.desc ? `\n${String(s.desc).slice(0, 300)}` : '';
      const content = `📦 **${s.name || 'Unnamed'}**${desc}\n📁 ${s.cat || OTHER} · ⬇ ${s.downloads || 0} downloads${tags}` +
        (files.length ? '' : '\n*(no preview image)*') +
        (hasFile ? '' : '\n*(no file attached)*');

      await interaction.editReply({ content, files, components: [new ActionRowBuilder().addComponents(dlBtn, back)] });
      return;
    }

    // Download → fetch the actual .litematic and post it as a downloadable file
    if (interaction.isButton() && interaction.customId.startsWith('sch_dl:')) {
      const id = interaction.customId.slice('sch_dl:'.length);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const s = await loadSchematicDoc(id);
      const fileData = s && (s.fileData || (s.versions && s.versions[0] && s.versions[0].fileData));
      if (!fileData) { await interaction.editReply({ content: '⚠️ No file is attached to this schematic.' }); return; }
      const dec = decodeDataUrl(fileData);
      if (!dec) { await interaction.editReply({ content: '⚠️ Could not read the file for this schematic.' }); return; }
      const name = s.fileName || `${(s.name || 'schematic').replace(/[^a-z0-9_\- ]/gi, '_')}.litematic`;
      const file = new AttachmentBuilder(dec.buffer, { name });
      await interaction.editReply({ content: `⬇ **${s.name || 'Schematic'}** — here you go:`, files: [file] });
      return;
    }
  } catch (err) {
    console.error('interaction error:', err);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content: '⚠️ Something went wrong handling that. Please try again.', flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content: '⚠️ Something went wrong handling that. Please try again.', flags: MessageFlags.Ephemeral });
      }
    } catch {}
  }
});

// ── Boot ─────────────────────────────────────────────────────────────────────
if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN is not set. Add it in Railway → Variables.');
  process.exit(1);
}
await registerCommands();
client.login(process.env.DISCORD_TOKEN);

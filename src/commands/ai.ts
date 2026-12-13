import { SlashCommandBuilder, type GuildMember } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getModFeedChannelId } from '../db/repositories/config.js';
import { listAudit, type AuditRow } from '../db/repositories/aiAudit.js';
import { pruneSafetyRecords } from '../ai/safety/retention.js';
import { getPlayer } from '../db/repositories/players.js';
import { getAiClients, narrationClientStatus } from '../ai/llmClient.js';
import { isNarrationEnabled } from '../ai/narration.js';
import { addServerTerm, getServerTerms, removeServerTerm } from '../ai/safety/blocklist.js';
import { clearPause, isAiPaused, pausedUntil } from '../ai/safety/strikes.js';
import { clearServerLore, fetchAttachmentText, loreStatus, saveLore, showLoreReply, templateReply } from '../discord/loreFlow.js';
import { isGm } from './gm.js';
import type { Command } from '../types.js';

/**
 * GM tools for the AI's safety layer (`/gm` is at Discord's size limit for one
 * command). Replies are private to the GM.
 */

const time = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

function who(row: AuditRow, db: ReturnType<typeof getDb>): string {
  if (!row.user_id) return 'world';
  return getPlayer(db, row.user_id)?.character_name ?? `<@${row.user_id}>`;
}

type Checked = { reasons?: string[]; classifier?: { verdict: string; category?: string }[] };
const checkedReasons = (v: Checked | undefined) => [
  ...(v?.reasons ?? []),
  ...(v?.classifier ?? []).filter((c) => c.verdict !== 'safe').map((c) => `${c.verdict}${c.category ? `: ${c.category}` : ''}`),
];

function reasons(row: AuditRow): string {
  try {
    const v = JSON.parse(row.verdict ?? '{}') as Checked & { aiWritten?: boolean; stage?: string; input?: Checked; manner?: Checked; narration?: Checked };
    if (row.kind === 'report') return v.aiWritten ? 'AI-written message' : 'bot message';
    // A /do keeps each check separately; show where it ended and why.
    if (row.kind === 'do') return [v.stage, ...checkedReasons(v.input), ...checkedReasons(v.manner), ...checkedReasons(v.narration)].filter(Boolean).join('; ');
    return checkedReasons(v).join('; ');
  } catch {
    return '';
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * One audit row for a GM. Text that was posted (or that a player typed) is
 * shown; model text that was withheld is not — the bot doesn't repost what it
 * refused. It stays in the database for the operator.
 */
export function formatAuditRow(row: AuditRow, db: ReturnType<typeof getDb>, guildId: string): string {
  const head = `${time(row.at)} · ${row.kind} · ${who(row, db)} · **${row.outcome}**`;
  const why = reasons(row);
  const lines = [head + (why ? ` — ${why}` : '')];
  if (row.kind === 'report' && row.location_id && row.message_id) {
    lines.push(`-# https://discord.com/channels/${guildId}/${row.location_id}/${row.message_id}`);
  }
  if (row.input && row.kind !== 'report') lines.push(`-# in: ${clip(row.input.replace(/\s+/g, ' '), 140)}`);
  if (row.outcome === 'posted' && row.output) lines.push(`-# out: ${clip(row.output, 200)}`);
  else if (row.output) lines.push('-# out: (withheld — not shown)');
  return lines.join('\n');
}

const ai: Command = {
  data: new SlashCommandBuilder()
    .setName('ai')
    .setDescription('GM: the AI — safety status, audit trail, blocklist, world lore')
    .addSubcommand((s) => s.setName('status').setDescription('Safety status: classifiers, pause, mod-feed, blocklist'))
    .addSubcommand((s) => s.setName('audit').setDescription('Recent AI exchanges (30 days are kept)')
      .addUserOption((o) => o.setName('player').setDescription('Only this player'))
      .addIntegerOption((o) => o.setName('count').setDescription('How many (default 10, max 25)').setMinValue(1).setMaxValue(25)))
    .addSubcommandGroup((g) => g.setName('blocklist').setDescription("This server's blocked words (added to the built-in list)")
      .addSubcommand((s) => s.setName('add').setDescription('Block a word or phrase in AI text, names and bios')
        .addStringOption((o) => o.setName('term').setDescription('Word or phrase').setRequired(true).setMaxLength(60)))
      .addSubcommand((s) => s.setName('remove').setDescription('Unblock a word or phrase')
        .addStringOption((o) => o.setName('term').setDescription('Word or phrase').setRequired(true).setMaxLength(60)))
      .addSubcommand((s) => s.setName('list').setDescription("List this server's blocked words")))
    .addSubcommand((s) => s.setName('resume').setDescription('Lift an automatic safety pause early'))
    .addSubcommandGroup((g) => g.setName('lore').setDescription('World lore the narrator draws on')
      .addSubcommand((s) => s.setName('set').setDescription('Upload lore (checked before it is saved)')
        .addAttachmentOption((o) => o.setName('file').setDescription('A .md or .txt file, up to 16,000 characters').setRequired(true)))
      .addSubcommand((s) => s.setName('show').setDescription('Send back the saved lore'))
      .addSubcommand((s) => s.setName('clear').setDescription('Remove the saved lore'))
      .addSubcommand((s) => s.setName('template').setDescription('A starter lore file to fill in'))),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const member = interaction.member as GuildMember | null;
    if (!member || !isGm(member, db)) {
      await interaction.editReply({ content: 'GM only.' });
      return;
    }
    const now = Date.now();
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    if (group === 'lore') {
      if (sub === 'set') {
        const file = interaction.options.getAttachment('file', true);
        const ai = await getAiClients();
        const content = await saveLore({
          db, gmId: interaction.user.id, now,
          file: { name: file.name, size: file.size, contentType: file.contentType, url: file.url },
          fetchText: fetchAttachmentText,
          classifiers: ai?.safety ?? null,
        });
        await interaction.editReply({ content, allowedMentions: { parse: [] } });
      } else if (sub === 'clear') {
        await interaction.editReply({ content: await clearServerLore(db, interaction.user.id, now) });
      } else {
        await interaction.editReply(sub === 'show' ? showLoreReply(db) : templateReply());
      }
      return;
    }

    if (group === 'blocklist') {
      if (sub === 'list') {
        const terms = getServerTerms(db);
        await interaction.editReply({ content: terms.length ? `Blocked here (plus the built-in list): ${terms.map((t) => `\`${t}\``).join(', ')}` : 'No server terms (the built-in list still applies).' });
        return;
      }
      const term = interaction.options.getString('term', true);
      if (sub === 'add') {
        const folded = addServerTerm(db, term);
        await interaction.editReply({ content: folded ? `Blocked \`${folded}\` in AI text, character names and bios.` : 'Nothing matchable in that term.' });
      } else {
        await interaction.editReply({ content: removeServerTerm(db, term) ? 'Unblocked.' : 'That term was not on the list.' });
      }
      return;
    }

    if (sub === 'audit') {
      const player = interaction.options.getUser('player');
      pruneSafetyRecords(db, Date.now()); // never show a row past its retention
      const rows = listAudit(db, { userId: player?.id, limit: interaction.options.getInteger('count') ?? 10 });
      const body = rows.length ? rows.map((r) => formatAuditRow(r, db, interaction.guildId!)).join('\n') : 'No AI exchanges recorded in the last 30 days.';
      await interaction.editReply({ content: clip(body, 1990), allowedMentions: { parse: [] } });
      return;
    }

    if (sub === 'resume') {
      clearPause(db);
      await interaction.editReply({ content: 'Safety pause lifted.' });
      return;
    }

    const status = await narrationClientStatus();
    const lines = [
      `Narration: ${isNarrationEnabled(db) ? 'on' : 'off'} · client: ${status === 'no-safety' ? 'no safety classifier configured (AI stays off)' : status}`,
      isAiPaused(db, now) ? `⏸️ Paused after repeated safety flags until ${time(pausedUntil(db))} (\`/ai resume\` lifts it).` : 'Not paused.',
      getModFeedChannelId(db) ? 'Mod-feed: set — safety alerts and 🚩 reports go there.' : '⚠️ Mod-feed not set: safety alerts and 🚩 reports are only in `/ai audit`. Set it with `/gm config mod-feed-channel`.',
      `Server blocklist: ${getServerTerms(db).length} term(s).`,
      loreStatus(db),
    ];
    await interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
  },
};

export default ai;

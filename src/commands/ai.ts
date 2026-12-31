import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType, SlashCommandBuilder, type GuildMember, type SlashCommandChannelOption } from 'discord.js';
import { answerStoryForm, clearStory, saveGmStory, showStory, storyEditModal, storyEditRefusal, storyMemoryStatus } from '../discord/storyAdmin.js';
import { getDb } from '../db/connection.js';
import { getModFeedChannelId } from '../db/repositories/config.js';
import { listAudit, type AuditRow } from '../db/repositories/aiAudit.js';
import { pruneSafetyRecords } from '../ai/safety/retention.js';
import { getPlayer } from '../db/repositories/players.js';
import { getAiClients, narrationClientStatus } from '../ai/llmClient.js';
import { isNarrationEnabled, sceneLinesStatus } from '../ai/narration.js';
import { addServerTerm, getServerTerms, removeServerTerm } from '../ai/safety/blocklist.js';
import { clearPause, isAiPaused, pausedUntil } from '../ai/safety/strikes.js';
import { clearServerLore, fetchAttachmentText, loreStatus, saveLore, showLoreReply, templateReply } from '../discord/loreFlow.js';
import { clearServerVoice, saveVoice, showVoice, styleStatus, updateStyle, voiceStatus } from '../discord/voiceFlow.js';
import { VOICE_MAX_CHARS, type Creativity } from '../ai/style.js';
import { isGm } from './gm.js';
import type { Command, Db } from '../types.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';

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

/** A line that named the setting (2026-12-17): what it named and how the retry went. */
type SettingLog = { named?: string; retried?: boolean; stillNamed?: boolean; kept?: string };
const settingNote = (st: SettingLog | undefined) => {
  if (!st?.named) return '';
  const how = !st.retried ? 'not retried' : st.kept ? `retried, kept the ${st.kept}` : st.stillNamed ? 'retried, named again' : 'retried';
  return `named the place ("${st.named}"), ${how}`;
};

/** A line that repeated an earlier one here (the scene so far, 2026-12-19): the words, and how the rewrite went. */
type RepeatLog = { phrase?: string; retried?: boolean; kept?: string };
const repeatNote = (r: RepeatLog | undefined) => {
  if (!r?.phrase) return '';
  const how = !r.retried ? 'not rewritten' : r.kept ? `rewritten, kept the ${r.kept}` : 'rewritten';
  return `repeated an earlier line ("${r.phrase}"), ${how}`;
};

/** A /do line that brought in someone the event didn't name (the re-check, 2026-12-19): the pronoun, and the retry. */
type OthersLog = { pronoun?: string; retried?: boolean; kept?: string };
const othersNote = (o: OthersLog | undefined) => {
  if (!o?.pronoun) return '';
  const how = !o.retried ? 'not retried' : o.kept ? `retried, still failed (${o.kept})` : 'retried';
  return `brought in someone the event didn't name ("${o.pronoun}"), ${how}`;
};

function reasons(row: AuditRow): string {
  try {
    const v = JSON.parse(row.verdict ?? '{}') as Checked & { aiWritten?: boolean; stage?: string; mode?: string; line?: Checked; input?: Checked; manner?: Checked; narration?: Checked; language?: string; setting?: SettingLog; repeat?: RepeatLog; others?: OthersLog };
    if (row.kind === 'report') return v.aiWritten ? 'AI-written message' : 'bot message';
    // A /do or a narrated line in a language other than English says which.
    const language = typeof v.language === 'string' ? `in ${v.language}` : '';
    // A /do keeps each check separately; show where it ended and why.
    if (row.kind === 'do') {
      return [v.mode === 'rp' ? '/rp' : '', v.stage, language, ...checkedReasons(v.input), ...checkedReasons(v.line), ...checkedReasons(v.manner), ...checkedReasons(v.narration), othersNote(v.others), settingNote(v.setting), repeatNote(v.repeat)].filter(Boolean).join('; ');
    }
    return [language, ...checkedReasons(v), settingNote(v.setting), repeatNote(v.repeat)].filter(Boolean).join('; ');
  } catch {
    return '';
  }
}

/** A place for `/ai story`: a location's channel, or a private room's thread. */
const storyPlace = (o: SlashCommandChannelOption): SlashCommandChannelOption =>
  o.setName('place').setDescription("The place: a location's channel, or a private room's thread")
    .addChannelTypes(ChannelType.GuildText, ChannelType.PublicThread, ChannelType.PrivateThread);

/** `/ai story show | edit | clear` (story memory, 2026-12-27). The reply is the GM's alone. */
async function storyCommand(interaction: Parameters<Command['execute']>[0], db: Db, sub: string): Promise<void> {
  const channelId = interaction.options.getChannel('place', sub === 'edit')?.id ?? null;
  const quiet = { allowedMentions: { parse: [] as [] } };
  if (sub === 'show') {
    await interaction.editReply({ content: showStory(db, channelId), ...quiet });
    return;
  }
  const button = (id: string, label: string, style: ButtonStyle) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  if (sub === 'clear') {
    if (channelId) {
      await interaction.editReply({ content: clearStory(db, channelId), ...quiet });
      return;
    }
    const msg = await interaction.editReply({
      content: "Clear every place's story notes and the world events? Recent lines stay.",
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button('story:clear-all', 'Clear everything', ButtonStyle.Danger), button('story:keep', 'Cancel', ButtonStyle.Secondary))],
    });
    const btn = await msg.awaitMessageComponent({ filter: (i) => i.user.id === interaction.user.id, componentType: ComponentType.Button, time: 60_000 }).catch(() => null);
    const content = btn?.customId === 'story:clear-all' ? clearStory(db, null) : 'Nothing was cleared.';
    if (btn) await btn.update({ content, components: [] });
    else await interaction.editReply({ content, components: [] });
    return;
  }
  // edit: the notes, and a button that opens the form (as /character's Edit does). Not while story memory waits for
  // its clean-up; the notes leave room for the hint (sixth review).
  const refused = storyEditRefusal(db);
  if (refused) {
    await interaction.editReply({ content: refused, ...quiet });
    return;
  }
  const hint = 'Press **Edit** to change them.';
  const msg = await interaction.editReply({
    content: clip(`${showStory(db, channelId!, 1990 - hint.length - 2)}\n\n${hint}`, 1990),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button('story:edit', 'Edit', ButtonStyle.Primary))],
    ...quiet,
  });
  const btn = await msg.awaitMessageComponent({ filter: (i) => i.user.id === interaction.user.id, componentType: ComponentType.Button, time: 300_000 }).catch(() => null);
  if (!btn) {
    await interaction.editReply({ components: [] }).catch(() => {});
    return;
  }
  const formId = `story:form:${btn.id}`;
  await btn.showModal(storyEditModal(db, channelId!, formId));
  const form = await btn.awaitModalSubmit({ filter: (i) => i.user.id === btn.user.id && i.customId === formId, time: 600_000 }).catch(() => null);
  if (!form) return;
  const field = (id: string) => {
    try {
      return form.fields.getTextInputValue(id);
    } catch {
      return '';
    }
  };
  await answerStoryForm(form, async () => saveGmStory(db, channelId!, field('notes'), field('world'), interaction.user.id, (await getAiClients())?.safety ?? [], Date.now()));
  await interaction.editReply({ components: [] }).catch(() => {});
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

/**
 * `/ai voice set|show|clear` and `/ai style`: the reply, or null for any other
 * subcommand. Classifiers are fetched only when a voice is being saved.
 */
export async function voiceOrStyleReply(
  db: Db,
  gmId: string,
  now: number,
  group: string | null,
  sub: string,
  opts: { text?: string | null; creativity?: Creativity | null; language?: string | null },
  classifiers: () => Promise<SafetyClassifier[] | null>,
): Promise<string | null> {
  if (group === 'voice') {
    if (sub === 'set') return saveVoice({ db, gmId, now, text: opts.text ?? '', classifiers: await classifiers() });
    if (sub === 'clear') return clearServerVoice(db, gmId, now);
    return showVoice(db);
  }
  if (group === null && sub === 'style') return updateStyle(db, gmId, { creativity: opts.creativity, language: opts.language });
  return null;
}

const ai: Command = {
  data: new SlashCommandBuilder()
    .setName('ai')
    .setDescription('GM: the AI — safety, audit, blocklist, world lore, story memory, narrator voice and style')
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
      .addSubcommand((s) => s.setName('template').setDescription('A starter lore file to fill in')))
    .addSubcommandGroup((g) => g.setName('story').setDescription("The narrator's story memory: each place's notes, and the world events")
      .addSubcommand((s) => s.setName('show').setDescription("A place's story notes, or (no place) the world events")
        .addChannelOption((o) => storyPlace(o)))
      .addSubcommand((s) => s.setName('edit').setDescription("Correct a place's story notes and its world line")
        .addChannelOption((o) => storyPlace(o).setRequired(true)))
      .addSubcommand((s) => s.setName('clear').setDescription("Clear a place's notes and world line, or (no place) every place's")
        .addChannelOption((o) => storyPlace(o))))
    .addSubcommandGroup((g) => g.setName('voice').setDescription("The narrator's manner, in your words")
      .addSubcommand((s) => s.setName('set').setDescription('Describe how the narrator speaks (checked before it is saved)')
        .addStringOption((o) => o.setName('text').setDescription('e.g. "Gruff and terse, like an old dock foreman"').setRequired(true).setMaxLength(VOICE_MAX_CHARS)))
      .addSubcommand((s) => s.setName('show').setDescription('Show the saved voice'))
      .addSubcommand((s) => s.setName('clear').setDescription('Go back to the built-in voice')))
    .addSubcommand((s) => s.setName('style').setDescription('Narration creativity and language (no options: show them)')
      .addStringOption((o) => o.setName('creativity').setDescription('How much description the narrator adds (default medium)')
        .addChoices({ name: 'low — plain', value: 'low' }, { name: 'medium — some detail', value: 'medium' }, { name: 'high — vivid', value: 'high' }))
      .addStringOption((o) => o.setName('language').setDescription('The language AI narration is written in (default English)')
        .setAutocomplete(true).setMaxLength(40))),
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

    if (group === 'story') {
      await storyCommand(interaction, db, sub);
      return;
    }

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

    const styled = await voiceOrStyleReply(db, interaction.user.id, now, group, sub, {
      text: group === 'voice' && sub === 'set' ? interaction.options.getString('text', true) : null,
      creativity: sub === 'style' ? (interaction.options.getString('creativity') as Creativity | null) : null,
      language: sub === 'style' ? interaction.options.getString('language') : null,
    }, async () => (await getAiClients())?.safety ?? null);
    if (styled !== null) {
      await interaction.editReply({ content: clip(styled, 1990), allowedMentions: { parse: [] } });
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
      sceneLinesStatus(db),
      isAiPaused(db, now) ? `⏸️ Paused after repeated safety flags until ${time(pausedUntil(db))} (\`/ai resume\` lifts it).` : 'Not paused.',
      getModFeedChannelId(db) ? 'Mod-feed: set — safety alerts and 🚩 reports go there.' : '⚠️ Mod-feed not set: safety alerts and 🚩 reports are only in `/ai audit`. Set it with `/gm config mod-feed-channel`.',
      `Server blocklist: ${getServerTerms(db).length} term(s).`,
      loreStatus(db),
      voiceStatus(db),
      styleStatus(db),
      ...[storyMemoryStatus(db)].filter((l): l is string => l !== null),
    ];
    await interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
  },
};

export default ai;

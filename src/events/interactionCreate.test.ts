import Database from 'better-sqlite3';
import { MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';

// The router notes where each command was used (2026-12-20): an in-memory world, never a file under data/.
const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { default: interactionCreate } = await import('./interactionCreate.js');

/** Minimal chat-input interaction stub the router understands. */
function fakeInteraction(opts: {
  commandName: string;
  guildId?: string | null;
  command?: unknown;
}) {
  const commands = new Map<string, unknown>();
  if (opts.command) commands.set(opts.commandName, opts.command);
  const interaction = {
    commandName: opts.commandName,
    guildId: opts.guildId === undefined ? 'g1' : opts.guildId,
    replied: false,
    deferred: false,
    isAutocomplete: () => false,
    isChatInputCommand: () => true,
    isMessageContextMenuCommand: () => false,
    isButton: () => false,
    client: { commands },
    deferReply: vi.fn(async function (this: typeof interaction) {
      this.deferred = true;
    }),
    reply: vi.fn(async () => {}),
    editReply: vi.fn(async () => {}),
    followUp: vi.fn(async () => {}),
  };
  return interaction;
}

const run = (i: unknown) => interactionCreate.execute(i);

describe('interactionCreate router', () => {
  it('defers ephemerally before running the handler', async () => {
    const order: string[] = [];
    const execute = vi.fn(async () => { order.push('execute'); });
    const i = fakeInteraction({ commandName: 'gm', command: { execute } });
    i.deferReply.mockImplementation(async () => { order.push('defer'); i.deferred = true; });

    await run(i);

    expect(i.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(order).toEqual(['defer', 'execute']); // defer happens first
  });

  it('defers publicly for a command with ephemeral: false', async () => {
    const i = fakeInteraction({ commandName: 'ping', command: { ephemeral: false, execute: vi.fn() } });
    await run(i);
    expect(i.deferReply).toHaveBeenCalledWith({});
  });

  it("doesn't defer a command that opens a form (defer: false), and reports its errors with a reply (2026-12-17)", async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const i = fakeInteraction({ commandName: 'edit', command: { defer: false, execute: vi.fn(async () => { throw new Error('boom'); }) } });
    await run(i);
    expect(i.deferReply).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledWith({ content: 'Something went wrong running that command.', flags: MessageFlags.Ephemeral });
    expect(i.editReply).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('rejects DM usage before deferring', async () => {
    const i = fakeInteraction({ commandName: 'gm', guildId: null, command: { execute: vi.fn() } });
    await run(i);
    expect(i.reply).toHaveBeenCalledWith({
      content: 'This command can only be used in a server.',
      flags: MessageFlags.Ephemeral,
    });
    expect(i.deferReply).not.toHaveBeenCalled();
  });

  it('does not defer for an unknown command', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i = fakeInteraction({ commandName: 'nope' });
    await run(i);
    expect(i.deferReply).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reports handler errors via editReply on the deferred reply', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const i = fakeInteraction({
      commandName: 'gm',
      command: { execute: vi.fn(async () => { throw new Error('boom'); }) },
    });
    await run(i);
    expect(i.editReply).toHaveBeenCalledWith({
      content: 'Something went wrong running that command.',
    });
    err.mockRestore();
  });
});

describe('interactionCreate router — message menu commands', () => {
  function menuInteraction(menu: unknown, guildId: string | null = 'g1') {
    const menus = new Map<string, unknown>();
    if (menu) menus.set('Who posted this?', menu);
    const i = {
      commandName: 'Who posted this?', guildId, replied: false, deferred: false,
      isAutocomplete: () => false, isButton: () => false, isMessageContextMenuCommand: () => true, isChatInputCommand: () => false,
      client: { commands: new Map(), menus },
      deferReply: vi.fn(async () => { i.deferred = true; }),
      reply: vi.fn(async () => {}), editReply: vi.fn(async () => {}), followUp: vi.fn(async () => {}),
    };
    return i;
  }

  it('defers ephemerally, then runs it', async () => {
    const execute = vi.fn(async () => {});
    const i = menuInteraction({ execute });
    await run(i);
    expect(i.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(execute).toHaveBeenCalledWith(i);
  });

  it("doesn't defer one that opens a form", async () => {
    const i = menuInteraction({ defer: false, execute: vi.fn(async () => {}) });
    await run(i);
    expect(i.deferReply).not.toHaveBeenCalled();
  });

  it('works only in a server, and reports a failure privately', async () => {
    const outside = menuInteraction({ execute: vi.fn() }, null);
    await run(outside);
    expect(outside.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
    const failing = menuInteraction({ execute: vi.fn(async () => { throw new Error('x'); }) });
    await run(failing);
    expect(failing.editReply).toHaveBeenCalledWith({ content: 'Something went wrong with that.' });
    const formFailing = menuInteraction({ defer: false, execute: vi.fn(async () => { throw new Error('x'); }) });
    await run(formFailing);
    expect(formFailing.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'Something went wrong with that.' }));
  });
});

describe('interactionCreate router — narration language autocomplete', () => {
  const auto = (commandName: string, focused: string, option = 'language') => {
    const respond = vi.fn(async () => {});
    const i = {
      commandName, guildId: 'g1', isAutocomplete: () => true,
      options: { getFocused: (full?: boolean) => (full ? { name: option, value: focused } : focused) },
      respond,
    };
    return { i, respond };
  };

  it('offers the listed languages for /ai style, and "server default" too for /character', async () => {
    const gm = auto('ai', 'jap');
    await run(gm.i);
    expect(gm.respond).toHaveBeenCalledWith([{ name: 'Japanese', value: 'Japanese' }]);
    const player = auto('character', '');
    await run(player.i);
    const choices = (player.respond.mock.calls[0] as unknown as [{ value: string }[]])[0];
    expect(choices[0].value).toBe('default');
    expect(choices).toHaveLength(25);
  });

  it('offers nothing for another option or another command', async () => {
    const other = auto('ai', 'jap', 'term');
    await run(other.i);
    expect(other.respond).toHaveBeenCalledWith([]);
    const move = auto('move', 'jap');
    await run(move.i);
    expect(move.respond).toHaveBeenCalledWith([]);
  });
});

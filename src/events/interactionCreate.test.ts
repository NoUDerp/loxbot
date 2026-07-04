import { MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import interactionCreate from './interactionCreate.js';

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

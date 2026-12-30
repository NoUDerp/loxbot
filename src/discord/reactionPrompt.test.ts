import { NARRATION_COLOR } from './aiIdentity.js';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  NEXT, NO, NUMBERS, PREV, YES,
  askChoice, askYesNo, choiceEmojis, normalizeEmoji, readChoiceReaction, readYesNoReaction, renderQuestion, runReactionPrompt,
  type PromptMessage, type PromptPayload, MENU_PAGE_SIZE, questionComponents } from './reactionPrompt.js';

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Item ${i + 1}` }));

describe('emoji reading', () => {
  it('treats emoji with or without a variation selector or skin tone as the same', () => {
    expect(normalizeEmoji('1⃣')).toBe(normalizeEmoji(NUMBERS[0]));
    expect(readYesNoReaction('👍🏽')).toBe(0);
    expect(readYesNoReaction(NO)).toBe(1);
    expect(readYesNoReaction('🎉')).toBeNull();
    expect(readYesNoReaction(null)).toBeNull();
  });

  it('maps a number to the option on the current page', () => {
    expect(readChoiceReaction(NUMBERS[2], 0, 5)).toEqual({ kind: 'pick', index: 2 });
    expect(readChoiceReaction(NUMBERS[2], 1, 14)).toEqual({ kind: 'pick', index: 12 });
    expect(readChoiceReaction('3⃣', 0, 5)).toEqual({ kind: 'pick', index: 2 });
  });

  it('ignores a number with no option behind it', () => {
    expect(readChoiceReaction(NUMBERS[5], 0, 5)).toBeNull();
    expect(readChoiceReaction(NUMBERS[4], 1, 14)).toBeNull();
    expect(readChoiceReaction('🎉', 0, 5)).toBeNull();
  });

  it('turns pages, wrapping, only when there is more than one page', () => {
    expect(readChoiceReaction(NEXT, 0, 25)).toEqual({ kind: 'page', page: 1 });
    expect(readChoiceReaction(NEXT, 2, 25)).toEqual({ kind: 'page', page: 0 });
    expect(readChoiceReaction(PREV, 0, 25)).toEqual({ kind: 'page', page: 2 });
    expect(readChoiceReaction(NEXT, 0, 10)).toBeNull();
  });

  it('seeds one number per option, plus page turners for long lists', () => {
    expect(choiceEmojis(3)).toEqual(NUMBERS.slice(0, 3));
    expect(choiceEmojis(10)).toEqual(NUMBERS);
    expect(choiceEmojis(11)).toEqual([...NUMBERS, PREV, NEXT]);
  });
});

describe('renderQuestion', () => {
  it('addresses the user and numbers the options to match the reactions', () => {
    expect(renderQuestion('42', 'Sell what?', [{ label: 'Ore', description: '+5cr each' }, { label: 'Lamp' }]))
      .toBe(`<@42> Sell what?\n${NUMBERS[0]} Ore — +5cr each\n${NUMBERS[1]} Lamp`);
    expect(renderQuestion('42', 'Board the shuttle?', null)).toBe('<@42> Board the shuttle?');
  });

  it('shows one page of a long list and says which', () => {
    const text = renderQuestion('42', 'Pick', items(23), 2);
    expect(text).toContain(`${NUMBERS[0]} Item 21`);
    expect(text).toContain(`${NUMBERS[2]} Item 23`);
    expect(text).not.toContain('Item 20');
    expect(text).toContain('Page 3 of 3');
  });
});

/** A message that records what the bot does to it and lets a test click reactions. */
function fakeMessage(options: { failReact?: boolean } = {}) {
  const events = new EventEmitter();
  const state = { reacted: [] as string[], edits: [] as PromptPayload[], deleted: false, sent: null as PromptPayload | null };
  let timer: NodeJS.Timeout | undefined;
  const message: PromptMessage = {
    async react(emoji) {
      if (options.failReact) throw new Error('Missing Permissions');
      state.reacted.push(emoji);
    },
    async edit(payload) { state.edits.push(payload); },
    async delete() { state.deleted = true; },
    createReactionCollector({ time }) {
      timer = setTimeout(() => events.emit('end'), time);
      return {
        on: (event: string, listener: (...args: never[]) => void) => events.on(event, listener),
        stop: () => { clearTimeout(timer); },
      };
    },
  };
  const send = vi.fn(async (payload: PromptPayload) => { state.sent = payload; return message; });
  const click = (emoji: string, userId: string, event: 'collect' | 'remove' = 'collect') =>
    events.emit(event, { emoji: { name: emoji } }, { id: userId });
  return { send, state, click };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('runReactionPrompt', () => {
  it('asks yes/no with thumbs, pings only the asked user, and deletes the question once answered', async () => {
    const { send, state, click } = fakeMessage();
    const pending = runReactionPrompt(send, 'u1', 'Accept the trade from @everyone?', null);
    await tick();
    // The question in the text, readable with cards off; its choices on a card (2026-12-30, the review).
    expect(state.sent).toEqual({ content: '<@u1> Accept the trade from @everyone?', embeds: [{ color: NARRATION_COLOR, description: `${YES} Yes · ${NO} No` }], allowedMentions: { users: ['u1'] } });
    expect(state.reacted).toEqual([YES, NO]);
    click(NO, 'u1');
    expect(await pending).toEqual({ status: 'answered', index: 1 });
    expect(state.deleted).toBe(true);
  });

  it("ignores other users' reactions and emoji that aren't options", async () => {
    const { send, click } = fakeMessage();
    const pending = runReactionPrompt(send, 'u1', 'Pick', items(3));
    await tick();
    click(NUMBERS[0], 'someone-else');
    click('🎉', 'u1');
    click(NUMBERS[7], 'u1');
    click(NUMBERS[1], 'u1');
    click(NUMBERS[2], 'u1');
    expect(await pending).toEqual({ status: 'answered', index: 1 });
  });

  it('takes an answer clicked before the bot has finished adding reactions, and stops adding', async () => {
    const { send, state, click } = fakeMessage();
    const pending = runReactionPrompt(send, 'u1', 'Pick', items(10));
    await Promise.resolve();
    await Promise.resolve();
    click(NUMBERS[0], 'u1');
    expect(await pending).toEqual({ status: 'answered', index: 0 });
    expect(state.reacted.length).toBeLessThan(10);
  });

  it('turns the page on a click or an un-click, then picks from the page shown', async () => {
    const { send, state, click } = fakeMessage();
    const pending = runReactionPrompt(send, 'u1', 'Pick', items(25));
    await tick();
    expect(state.reacted).toEqual([...NUMBERS, PREV, NEXT]);
    click(NEXT, 'u1');
    click(NEXT, 'u1', 'remove');
    expect(state.edits.at(-1)?.embeds[0]?.description).toContain('*Page 3 of 3');
    expect(state.edits.at(-1)?.embeds[0]?.description).not.toContain('-#'); // small text may not show in a card
    expect(state.edits.at(-1)?.content).toBe(state.sent?.content); // the question stays in the text
    click(NUMBERS[9], 'u1');
    click(NUMBERS[4], 'u1');
    expect(await pending).toEqual({ status: 'answered', index: 24 });
  });

  it('with no card, a page turn edits the whole question as text (review, 2026-12-30)', async () => {
    const { send, state, click } = fakeMessage();
    const pending = runReactionPrompt(send, 'u1', 'Pick', items(25), undefined, undefined, false);
    await tick();
    click(NEXT, 'u1');
    expect(state.edits.at(-1)).toEqual({ content: renderQuestion('u1', 'Pick', items(25), 1), embeds: [], allowedMentions: { users: ['u1'] } });
    click(NUMBERS[0], 'u1');
    expect(await pending).toEqual({ status: 'answered', index: 10 });
  });

  it('stops when told to (a newer /do, 2026-12-21), and deletes the question', async () => {
    const { send, state } = fakeMessage();
    const stop = new AbortController();
    const pending = runReactionPrompt(send, 'u1', 'Accept?', null, 60_000, stop.signal);
    await tick();
    stop.abort();
    expect(await pending).toEqual({ status: 'cancelled' });
    expect(state.deleted).toBe(true);
  });

  it('a stop while the question is being posted still stops it, and deletes it (review)', async () => {
    const { send, state } = fakeMessage();
    let posted: () => void = () => {};
    const slowSend = vi.fn(async (payload: PromptPayload) => { await new Promise<void>((r) => { posted = r; }); return send(payload); });
    const stop = new AbortController();
    const pending = runReactionPrompt(slowSend, 'u1', 'Accept?', null, 60_000, stop.signal);
    await tick();
    stop.abort();
    posted();
    expect(await pending).toEqual({ status: 'cancelled' });
    expect(state.deleted).toBe(true);
  });

  it('an answer that came first wins over a stop', async () => {
    const { send, click } = fakeMessage();
    const stop = new AbortController();
    const pending = runReactionPrompt(send, 'u1', 'Accept?', null, 60_000, stop.signal);
    await tick();
    click(YES, 'u1');
    stop.abort();
    expect(await pending).toEqual({ status: 'answered', index: 0 });
  });

  it('times out and still deletes the question', async () => {
    const { send, state } = fakeMessage();
    expect(await runReactionPrompt(send, 'u1', 'Pick', items(2), 5)).toEqual({ status: 'timeout' });
    expect(state.deleted).toBe(true);
  });

  it('reports unavailable when the bot cannot post or cannot react', async () => {
    const failing = vi.fn(async () => { throw new Error('Missing Access'); });
    expect(await runReactionPrompt(failing, 'u1', 'Pick', items(2))).toEqual({ status: 'unavailable' });

    const { send, state } = fakeMessage({ failReact: true });
    expect(await runReactionPrompt(send, 'u1', 'Pick', items(2))).toEqual({ status: 'unavailable' });
    expect(state.deleted).toBe(true);
  });
});

/** A slash-command interaction with a channel the bot can (or cannot) post in. */
function fakeInteraction(options: { canPost?: boolean; componentAnswer?: Record<string, unknown> | null; hang?: boolean; embed?: boolean } = {}) {
  const fake = fakeMessage();
  const replies: { content?: string; components?: unknown[] }[] = [];
  const componentMessage = {
    delete: vi.fn(async () => {}),
    awaitMessageComponent: vi.fn(async ({ filter }: { filter: (i: { user: { id: string } }) => boolean }) => {
      if (options.hang) return new Promise(() => {});
      const answer = options.componentAnswer;
      if (!answer || !filter(answer as never)) throw new Error('time');
      return answer;
    }),
  };
  const interaction = {
    user: { id: 'u1' },
    channel: {
      isSendable: () => true,
      // Without Embed Links (2026-12-30): Discord would drop the card.
      ...(options.embed === false ? { guild: { members: { me: {} } }, permissionsFor: () => ({ has: () => false }) } : {}),
      send: options.canPost === false ? vi.fn(async () => { throw new Error('Missing Access'); }) : fake.send,
    },
    editReply: vi.fn(async (payload: { content?: string; components?: unknown[] }) => { replies.push(payload); return componentMessage; }),
    followUp: vi.fn(async (payload: { content?: string; components?: unknown[] }) => { replies.push(payload); return componentMessage; }),
  };
  return { interaction: interaction as never, raw: interaction, fake, replies, componentMessage };
}

describe('askChoice / askYesNo', () => {
  const choices = [{ label: 'Ore', value: 'ore' }, { label: 'Lamp', value: 'lamp' }];

  it('where the bot may not post cards, asks the whole question as text (2026-12-30, the review)', async () => {
    const { interaction, fake } = fakeInteraction({ embed: false });
    const pending = askChoice(interaction, 'Sell what?', choices);
    await tick();
    expect(fake.state.sent).toEqual({ content: renderQuestion('u1', 'Sell what?', choices), embeds: [], allowedMentions: { users: ['u1'] } });
    fake.click(NUMBERS[0], 'u1');
    expect(await pending).toBe('ore');
  });

  it('asks in the channel, points the private reply at it, and returns the picked value', async () => {
    const { interaction, fake, replies } = fakeInteraction();
    const pending = askChoice(interaction, 'Sell what?', choices);
    await tick();
    expect(replies[0].content).toContain('below');
    expect(fake.state.sent?.content).toBe('<@u1> Sell what?');
    expect(fake.state.sent?.embeds[0]?.description).toBe(`${NUMBERS[0]} Ore\n${NUMBERS[1]} Lamp`);
    fake.click(NUMBERS[1], 'u1');
    expect(await pending).toBe('lamp');
  });

  it('lets a different user answer a yes/no, and only that user', async () => {
    const { interaction, fake, raw } = fakeInteraction();
    const pending = askYesNo(interaction, 'Accept?', { userId: 'u2' });
    await tick();
    expect(raw.editReply).not.toHaveBeenCalled();
    fake.click(YES, 'u1');
    fake.click(YES, 'u2');
    expect(await pending).toBe(true);
  });

  it('returns null on a timeout without asking a second time', async () => {
    const { interaction, raw } = fakeInteraction();
    expect(await askYesNo(interaction, 'Accept?', { timeoutMs: 5 })).toBeNull();
    expect(raw.followUp).not.toHaveBeenCalled();
  });

  it('keeps a private question off the channel and asks on the private reply', async () => {
    const { interaction, fake, replies } = fakeInteraction({
      componentAnswer: { user: { id: 'u1' }, componentType: 3, customId: 'ask:choice', values: ['1'], deferUpdate: async () => {} },
    });
    expect(await askChoice(interaction, 'Take what?', choices, { private: true })).toBe('lamp');
    expect(fake.send).not.toHaveBeenCalled();
    expect(replies[0].components).toHaveLength(1);
    expect(replies.at(-1)?.components).toEqual([]);
  });

  it('a private question stops when told to: no answer, the reply cleared (2026-12-21)', async () => {
    const { interaction, replies } = fakeInteraction({ hang: true });
    const stop = new AbortController();
    const pending = askYesNo(interaction, 'Give 20 credits to Vael?', { private: true, signal: stop.signal });
    await tick();
    stop.abort();
    expect(await pending).toBeNull();
    expect(replies.at(-1)).toEqual({ content: '…', components: [] });
  });

  it('a private question stopped while it is being posted: no answer, the reply cleared (review)', async () => {
    const { interaction, raw, replies } = fakeInteraction({ hang: true });
    const edit = raw.editReply.getMockImplementation()!;
    let posted: () => void = () => {};
    raw.editReply.mockImplementationOnce(async (payload) => { await new Promise<void>((r) => { posted = r; }); return edit(payload); });
    const stop = new AbortController();
    const pending = askYesNo(interaction, 'Give 20 credits to Vael?', { private: true, signal: stop.signal });
    await tick();
    stop.abort();
    posted();
    expect(await Promise.race([pending, new Promise((r) => setTimeout(() => r('still waiting'), 50))])).toBeNull();
    expect(replies.at(-1)).toEqual({ content: '…', components: [] });
  });

  it('a channel question stops without being asked again privately', async () => {
    const { interaction, raw, fake } = fakeInteraction();
    const stop = new AbortController();
    const pending = askChoice(interaction, 'Take what?', choices, { signal: stop.signal });
    await tick();
    stop.abort();
    expect(await pending).toBeNull();
    expect(fake.state.deleted).toBe(true);
    expect(raw.followUp).not.toHaveBeenCalled();
    expect(raw.editReply).toHaveBeenCalledTimes(1); // only the pointer to the question
  });

  it('already stopped: nothing is asked', async () => {
    const { interaction, raw, fake } = fakeInteraction();
    const stop = new AbortController();
    stop.abort();
    expect(await askYesNo(interaction, 'Sure?', { private: true, signal: stop.signal })).toBeNull();
    expect(raw.editReply).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
  });

  it("ignores a click on another of the reply's buttons, such as /do's Try again (review)", async () => {
    const { interaction } = fakeInteraction({
      canPost: false,
      componentAnswer: { user: { id: 'u1' }, componentType: 2, customId: 'do:retry', deferUpdate: async () => {} },
    });
    expect(await askYesNo(interaction, 'Sure?', { private: true, timeoutMs: 5 })).toBeNull();
  });

  it('falls back to the private reply when the bot cannot post in the channel', async () => {
    const { interaction } = fakeInteraction({
      canPost: false,
      componentAnswer: { user: { id: 'u1' }, componentType: 2, customId: 'ask:1', deferUpdate: async () => {} },
    });
    expect(await askYesNo(interaction, 'Sure?')).toBe(false);
  });

  it('falls back to a public message with buttons for another user, then deletes it', async () => {
    const { interaction, raw, componentMessage } = fakeInteraction({
      canPost: false,
      componentAnswer: { user: { id: 'u2' }, componentType: 2, customId: 'ask:0', deferUpdate: async () => {} },
    });
    expect(await askYesNo(interaction, 'Accept?', { userId: 'u2' })).toBe(true);
    expect(raw.followUp).toHaveBeenCalledOnce();
    expect(componentMessage.delete).toHaveBeenCalledOnce();
  });
});

describe('private questions with long lists', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ label: `Item ${i + 1}`, value: `item${i + 1}` }));
  const json = (rows: unknown[]) => rows.map((r) => (r as { toJSON: () => { components: Record<string, unknown>[] } }).toJSON());

  it('shows 25 options per page, with page buttons only when the list is longer', () => {
    const [menu, buttons] = json(questionComponents('Drop what?', many, 0));
    expect(menu.components[0].options).toHaveLength(MENU_PAGE_SIZE);
    expect(menu.components[0].placeholder).toBe('Drop what? (page 1 of 2)');
    expect(buttons.components.map((b) => b.disabled)).toEqual([true, false]);
    const [menu2, buttons2] = json(questionComponents('Drop what?', many, 1));
    expect((menu2.components[0].options as { value: string }[]).map((o) => o.value)).toEqual(['25', '26', '27', '28', '29']);
    expect(buttons2.components.map((b) => b.disabled)).toEqual([false, true]);
    expect(questionComponents('Drop what?', many.slice(0, 25), 0)).toHaveLength(1);
  });

  it('turns the page on the private reply and returns a pick from the second page', async () => {
    const updates: unknown[] = [];
    const answers = [
      { user: { id: 'u1' }, componentType: 2, customId: 'ask:next', update: async (p: { components: unknown[] }) => { updates.push(p); } },
      { user: { id: 'u1' }, componentType: 3, customId: 'ask:choice', values: ['27'], deferUpdate: async () => {} },
    ];
    const message = { awaitMessageComponent: vi.fn(async () => answers.shift() ?? Promise.reject(new Error('time'))) };
    const replies: { components?: unknown[] }[] = [];
    const send = vi.fn();
    const interaction = {
      user: { id: 'u1' },
      channel: { isSendable: () => true, send },
      editReply: vi.fn(async (p: { components?: unknown[] }) => { replies.push(p); return message; }),
      followUp: vi.fn(),
    };
    expect(await askChoice(interaction as never, 'Drop what?', many, { private: true })).toBe('item28');
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(replies.at(-1)?.components).toEqual([]);
  });
});

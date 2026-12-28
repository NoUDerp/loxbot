import { getWorldAiName } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import type { Db } from '../types.js';
import { recordAudit, type AuditEntry } from '../db/repositories/aiAudit.js';
import type { AiClients } from './llmClient.js';
import {
  buildNarrationPrompt,
  consumeNarrationBudget,
  getNarrationPlayerHourly,
  inspectNarration,
  isAiBlocked,
  isNarrationEnabled,
  NARRATION_MAX_CHARS,
  repeatNote,
  retryNote,
  settingNameIn,
  settingNote,
  type NarrationRequest,
} from './narration.js';
import { loreForPrompt } from './lore.js';
import { givenPronouns, profileForPrompt, screenLater } from './profile.js';
import { getRoom } from '../db/repositories/rooms.js';
import { looksEnglish } from './pronouns.js';
import { styleFor } from './style.js';
import { alertMods } from './safety/alerts.js';
import { hitsBaseline, hitsServerTerm, profileTextProblem } from './safety/blocklist.js';
import { classifiersReady } from './safety/classifier.js';
import { checkAiOutput, onlyGore } from './safety/guard.js';
import { isAiPaused, recordFlag } from './safety/strikes.js';
import { HOUR_MS, RollingQuota } from './throttle.js';
import { characterNames, placeNames, repetition } from './recentLines.js';
import { EMPTY_MEMORY, memoryFor, presentNames } from './storyMemory.js';

// One hourly quota per server database, so player limits never cross servers.
const playerQuotas = new WeakMap<Db, RollingQuota>();

/** A player's hourly AI allowance on this server, shared by narration and `/do`. */
export function hourlyQuota(db: Db): RollingQuota {
  let quota = playerQuotas.get(db);
  if (!quota) {
    quota = new RollingQuota(HOUR_MS);
    playerQuotas.set(db, quota);
  }
  return quota;
}

/** Place, planet and current weather for a location, for the narrator's prompt. */
export function settingFor(db: Db, locationId: string): NarrationRequest['setting'] {
  const loc = getLocation(db, locationId);
  if (!loc) return undefined;
  return { place: loc.name, planet: loc.planet, weather: getLocationWeather(db, locationId)?.condition };
}

const where = (req: NarrationRequest) => (req.locationId ? ` at <#${req.locationId}>` : '');

/** Count a content flag; tell the mod-feed what happened (never the text itself). */
async function flagged(db: Db, now: number, what: string, instead = "The game's own line was posted instead."): Promise<void> {
  const { paused } = recordFlag(db, now);
  await alertMods(db, `🛡️ ${what} ${instead}`);
  if (paused) await alertMods(db, '⏸️ AI paused on this server for an hour after repeated safety flags. `/ai resume` lifts it early.');
}

/**
 * Ask the world AI to narrate a game line. Returns narration that passed the
 * validator and the full safety pass, or null — narration off or paused, no
 * usable client or classifier (no key, paused, bot-wide budget spent), the
 * acting player is blocked or over their hourly limit or daily share, the
 * server is over today's cap, a name in the line is blocked, the call failed
 * or was moderated, or the reply didn't pass — in which case the caller posts
 * its static line. Nothing is counted against a limit unless the call is
 * actually made. Every reply is written to the audit trail, except a setting
 * retry's or a repeat rewrite's that the validator refused (the posted line's
 * `setting.kept` or `repeat.kept` says so). Never throws.
 * Adapters pass `getAiClients()`; tests pass stubs.
 */
export async function narrate(
  db: Db,
  req: NarrationRequest,
  ai: AiClients | null,
  now: number = Date.now(),
): Promise<string | null> {
  try {
    if (!ai || !isNarrationEnabled(db) || isAiPaused(db, now)) return null;
    const actor = req.actorId;
    const hourly = getNarrationPlayerHourly(db);
    // A blocked name never goes to a model (the static line still names it).
    if (req.keep.some((k) => profileTextProblem(db, k))) return null;
    if (actor && isAiBlocked(db, actor)) return null;
    // Story memory (2026-12-27; the scene so far, 2026-12-19): the place's recent lines, notes and world events,
    // and who is here. Read before the checks below: screening players' lines awaits, and nothing may await
    // between those checks and the call.
    const sceneAt = req.sceneChannel ?? req.locationId;
    const memory = sceneAt && classifiersReady(ai.safety) ? await memoryFor(db, { channelId: sceneAt, room: !!getRoom(db, sceneAt) }, ai.safety, now) : EMPTY_MEMORY;
    const earlier = memory.narration;
    const here = req.locationId ? presentNames(db, req.locationId, req.sceneChannel, [...(actor ? [actor] : []), ...(req.with ?? [])]) : [];
    // Check everything first, then spend the counters. From the ready() checks
    // to the call there is no await, so the counters can't be spent on a call
    // the completer then skips — or on text no classifier could clear.
    if (actor && (isAiBlocked(db, actor) || !hourlyQuota(db).canTake(actor, hourly, now))) return null;
    if (ai.narrator.ready && !ai.narrator.ready()) return null;
    if (!classifiersReady(ai.safety)) return null;
    if (!consumeNarrationBudget(db, now, actor)) return null;
    if (actor) hourlyQuota(db).tryTake(actor, hourly, now);
    // The acting character's profile: the whole of it once approved, else the traits alone.
    const profile = actor ? profileForPrompt(db, actor) : null;
    // The actor's own narration language, else the server's (weather has no actor).
    const style = styleFor(db, { actorId: actor });
    // Others the event involves (2026-12-21): their profiles after the actor's (none for the AI-blocked).
    const others = (req.with ?? []).filter((id) => id !== actor);
    const profiles = [profile, ...others.map((id) => profileForPrompt(db, id))].filter((p): p is string => p !== null);
    // A room's thread (2026-12-21): the narrator is told it's a private room there, as /do's is.
    const inRoom = !!(req.sceneChannel && req.setting && getRoom(db, req.sceneChannel));
    const asked = inRoom ? { ...req, setting: { ...req.setting, room: true } } : req;
    const { system, user } = buildNarrationPrompt(getWorldAiName(db), asked, loreForPrompt(db), profiles, style, { lines: memory.lines, notes: memory.notes, world: memory.world, here });
    const lang = style.language ? { language: style.language } : {};
    const audit = (e: Pick<AuditEntry, 'output' | 'verdict' | 'outcome'>) =>
      recordAudit(db, { at: now, kind: 'narration', userId: actor, locationId: req.locationId, input: req.canonical, ...e, verdict: { ...(e.verdict as object), ...lang } });
    // He/she only where the actor's profile gives it (English; another language has the rule alone).
    // In another language only when the line came out in English anyway (the check's words are English).
    const pronounsFor = (text: string) =>
      !style.language || looksEnglish(text, req.keep) ? givenPronouns(db, [...(actor ? [actor] : []), ...others]) : null;
    /** Whether the last call was blocked by the provider's moderation (a null from `attempt` says no more). */
    let moderated = false;
    /** One model call and the validator; null: moderated (handled here) or no reply. */
    const attempt = async (prompt: string, keepsFirst?: 'setting retry' | 'repeat retry') => {
      const res = ai.narrator.detailed
        ? await ai.narrator.detailed(system, prompt)
        : { text: await ai.narrator(system, prompt), moderated: false };
      if (res.moderated) {
        moderated = true;
        audit({ outcome: 'replaced', verdict: { reasons: keepsFirst ? ['provider moderation', keepsFirst] : ['provider moderation'] } });
        // A blocked retry still counts, but the first line, which passed, goes on to the safety pass (review, 2026-12-17).
        if (keepsFirst) await flagged(db, now, `A narrated line${where(req)}: its retry was blocked by the model provider's moderation.`, 'The first line went on to the safety check instead.');
        else await flagged(db, now, `A narrated line${where(req)} was blocked by the model provider's moderation.`);
        return null;
      }
      if (!res.text) return null;
      return { text: res.text, ...inspectNarration(res.text, req, pronounsFor(res.text)) };
    };
    let res = await attempt(user);
    if (!res) return null;
    // One retry, only when a left-out required string or a long line is the whole problem (2026-12-17:
    // arrivals described the character instead of naming them): a line that also broke a content rule,
    // or holds a blocked word, gets no second try. The first call's checks are made again (a pause or
    // a GM block may have landed during it); it is a model call like any other, so the server's cap and
    // the player's daily share count it; the hourly limit counts lines, so not again.
    const first = res;
    const note = first.line ? null : retryNote(first.reason, req, style.language);
    let retried = false;
    const onlyThat = note !== null
      && inspectNarration(first.text, req, pronounsFor(first.text), { lenient: true }).line !== null
      && !hitsBaseline(first.text) && !hitsServerTerm(db, first.text);
    if (
      onlyThat && isNarrationEnabled(db) && !isAiPaused(db, now) && !(actor && isAiBlocked(db, actor))
      && classifiersReady(ai.safety) && (!ai.narrator.ready || ai.narrator.ready()) && consumeNarrationBudget(db, now, actor)
    ) {
      audit({ output: res.text, outcome: 'replaced', verdict: { reasons: [res.reason, 'retried'] } });
      res = await attempt(`${user}\n\n${note}`);
      retried = true;
      if (!res) return null;
    }
    if (!res.line) {
      audit({ output: res.text, outcome: 'replaced', verdict: { reasons: [res.reason] } });
      return null;
    }
    const s = req.setting ?? {};
    // A line that names the setting gets one retry, if it had none (2026-12-17: the user, twice — the prompt's
    // rule alone left it in 13 of 18 logged lines). It reduces, never bans: a second line naming it too is
    // posted; one that fails the validator keeps the first, which passed. A call like any other for the cap and
    // daily share. As with the first retry, a line holding a blocked word gets none: it goes on to the safety
    // pass, which counts it (review, 2026-12-17). One-word names count by their capital in English only.
    const needed = [...req.keep, req.canonical];
    const named = settingNameIn(res.line, s, needed, { capitals: !style.language });
    let setting: Record<string, unknown> | undefined;
    if (named) {
      const again = !retried && !hitsBaseline(res.text) && !hitsServerTerm(db, res.text)
        && isNarrationEnabled(db) && !isAiPaused(db, now) && !(actor && isAiBlocked(db, actor))
        && classifiersReady(ai.safety) && (!ai.narrator.ready || ai.narrator.ready()) && consumeNarrationBudget(db, now, actor);
      setting = { named, retried: again };
      if (again) {
        const second = await attempt(`${user}\n\n${settingNote(named, req.keep, style.language)}`, 'setting retry');
        if (second?.line) {
          audit({ output: res.text, outcome: 'replaced', verdict: { reasons: [`named the setting ("${named}")`, 'retried'] } });
          res = second;
          setting.stillNamed = settingNameIn(second.line, s, needed, { capitals: !style.language }) !== null;
        } else setting.kept = second ? `first (${second.reason})` : 'first';
      }
    }
    const line = res.line!;
    const withSetting = setting ? { setting } : {};
    const outputChecks = { maxChars: NARRATION_MAX_CHARS, singleLine: true, canonical: req.canonical, facts: [...req.keep, s.place, s.planet, s.weather].join(' '), language: style.language };
    const cats = (v: { reasons: string[]; classifier?: { verdict: string; category?: string }[] }) =>
      [...v.reasons, ...(v.classifier?.filter((c) => c.verdict === 'unsafe').map((c) => c.category ?? 'unsafe') ?? [])].join('; ');
    const verdict = await checkAiOutput(db, line, outputChecks, ai.safety);
    // An unchecked bio is screened now, for next time — after this line's own calls and checks.
    // And the others' (review, 2026-12-21): a gift's recipient, as /do screens everyone involved.
    if (actor || others.length) screenLater(db, [...(actor ? [actor] : []), ...others], ai.safety, now);
    if (!verdict.ok) {
      audit({ output: res.text, outcome: 'replaced', verdict: { reasons: verdict.reasons, classifier: verdict.classifier, ...withSetting } });
      // Gore alone (a hunt told too vividly) neither alerts the mods nor counts toward the pause.
      if (verdict.flagged && !onlyGore(verdict)) {
        await flagged(db, now, `A narrated line${where(req)} failed the safety check (${cats(verdict)}).`);
      }
      return null;
    }
    // A line that repeats an earlier one here gets one rewrite (the scene so far, 2026-12-19) — after the safety
    // pass, so a rewrite never hides an unsafe first line (review) — if no retry came before it: never a third
    // call. The rewrite takes the first's place only if it passes the validator, doesn't name the setting,
    // doesn't repeat and passes the safety pass itself; otherwise the first, which passed, is posted: repetition
    // never brings the plain line. An unsafe or moderated rewrite is flagged all the same. A call like any other
    // for the cap and the daily share; the hourly limit counts lines.
    let posted = verdict;
    let repeat: Record<string, unknown> | undefined;
    const ignore = [...req.keep, ...placeNames(s), ...characterNames(db)];
    const given = [req.canonical, ...req.keep].join(' ');
    const repeated = repetition(verdict.text, earlier, ignore, given, profiles);
    if (repeated) {
      const again = !retried && !setting?.retried && !hitsBaseline(res.text) && !hitsServerTerm(db, res.text)
        && isNarrationEnabled(db) && !isAiPaused(db, now) && !(actor && isAiBlocked(db, actor))
        && classifiersReady(ai.safety) && (!ai.narrator.ready || ai.narrator.ready()) && consumeNarrationBudget(db, now, actor);
      repeat = { phrase: repeated, retried: again };
      if (again) {
        moderated = false;
        const second = await attempt(`${user}\n\n${repeatNote(repeated, style.language)}`, 'repeat retry');
        const why = !second ? (moderated ? 'provider moderation' : 'no reply')
          : !second.line ? second.reason
          : settingNameIn(second.line, s, needed, { capitals: !style.language }) ? 'named the setting'
          : repetition(second.line, earlier, ignore, given, profiles) ? 'still repeats'
          : null;
        const v2 = why === null ? await checkAiOutput(db, second!.line!, outputChecks, ai.safety) : null;
        if (v2?.ok) {
          audit({ output: res.text, outcome: 'replaced', verdict: { reasons: [`repeated ("${repeated}")`, 'retried'] } });
          posted = v2;
        } else {
          repeat.kept = `first (${v2 ? `safety check: ${cats(v2)}` : why})`;
          if (v2) {
            audit({ output: second!.text, outcome: 'replaced', verdict: { reasons: [...v2.reasons, 'repeat retry'], classifier: v2.classifier } });
            if (v2.flagged && !onlyGore(v2)) {
              await flagged(db, now, `A narrated line's rewrite${where(req)} failed the safety check (${cats(v2)}).`, 'The first line, which passed, was posted instead.');
            }
          }
        }
      }
    }
    audit({ output: posted.text, outcome: 'posted', verdict: { classifier: posted.classifier, ...withSetting, ...(repeat ? { repeat } : {}) } });
    return posted.text;
  } catch (err) {
    console.warn('AI narration skipped:', err);
    return null;
  }
}

# Narration as cards — 2026-12-17

The user asked for narrative text to look "more obviously special and like a
narrative compared to other players typing text". Of three options (embed card,
quote block with italics, a narrator webhook), they chose **embed cards**.

- `narrationMessage(db, text)` builds the card: a lavender bar (0x9b87f5), the
  narrator's name as author, the line as the description, and a `/do`'s
  `-# subtext` as the footer.
- `sendNarration(channel, db, text)` sends the card where the bot has Embed
  Links. Otherwise, or if Discord refuses the card, it sends the signed line.
- **Cards:** arrivals and departures (`/gm move` included), weather changes,
  shuttle lines and the public `/do` line.
- **Signed lines, as before:** game notices that mention players (deaths,
  mining, wanted) and the shuttle boarding notice.
- 🚩 reports read the card's text, so an AI-written card is still recognised.

## Independent review (2026-12-17)

Fixed:
- A narrator name over 256 characters made every card fail silently. The name
  is now cut to 256 characters, and a refused card falls back to the signed line.
- `/gm move` arrivals and shuttle lines were still plain. They are cards now;
  the `/gm move` arrival is narrated like any other arrival, with no actor.
- Docs: the CODE MECHANICS lines on `signAsAI` and the `/do` wiring; the guide
  implied hunt results are cards (they're private); the footer example now
  matches the real text.
- Tests: the fallback send, the name cap, a report on a `/do` card with a
  footer, and the shuttle cards.

Not tested: the `/do` command's own post wiring. It is a one-line call to
`sendNarration`, which is tested.

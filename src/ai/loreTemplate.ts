/**
 * The starter lore file `/ai lore template` hands a GM. Guidance sits in
 * comment marks, which `normalizeLore` strips on upload, so an unedited
 * template adds only headings to the prompt.
 */
export const LORE_TEMPLATE = `# World lore

<!--
Fill in what The Curious should know about your world, then upload this file
with /ai lore set. Everything inside these comment marks is removed when you
upload, so you can leave them in.

- Up to 16,000 characters.
- Write facts about the world, told plainly. The Curious keeps its own voice
  and its rules whatever the lore says, so instructions to it are refused.
- The game still decides what happens: lore colours the description only.
- Use your planet and place names exactly as they are in your categories and
  channels, as headings, so the right section matches the right place.
- No links, @ signs or real people. Leave out any section you don't need.
-->

## Overview

<!-- A few sentences: what this world is, its era, what it feels like to live there. -->

## The Administration Assembly

<!-- The Order, The Safety and The Curious are built in. Add only what your world adds about them: how people regard them, where their presence is felt. -->

## Planets

### Planet name

<!-- One heading per planet: climate, landscape, who lives there, what it is known for. -->

## Places

### Place name

<!-- One heading per place: what it looks, sounds and smells like, and who is usually there. -->

## Peoples and factions

<!-- Groups, guilds, crews and rivalries. -->

## History

<!-- The events people still talk about, told plainly. -->

## Daily life and customs

<!-- Food and drink, money, festivals, greetings, sayings. -->

## Creatures

<!-- What lives in the wilds and the tunnels, and how people deal with it. -->

## Words and names

<!-- In-world terms and what they mean. -->
`;

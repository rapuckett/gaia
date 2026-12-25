// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SampleText } from './types';

export const en: SampleText = {
    garden: {
        title: `Garden cleanup plan`,
        ask: `Help me plan Saturday's garden cleanup. We have about three hours.`,
        answer: `Here's a plan that fits three hours:

1. **Clear (45 min):** rake leaves and pull dead annuals. Bag or compost as you go.
2. **Cut back (60 min):** prune broken branches and trim perennials to a few inches.
3. **Beds (45 min):** weed, then spread a thin layer of compost.
4. **Wrap up (30 min):** sweep paths, clean tools, put away hoses.

Bring gloves, pruners, a rake and two yard bags.`,
    },
    lease: {
        title: `Lease comparison`,
        ask: `Which of these leases lets me keep a cat?`,
        answer: `Only **Maple Street** does: one cat, with a $300 one-time fee (Maple-Street-lease.pdf, page 2).

Oak Avenue allows no pets (Oak-Avenue-lease.pdf, page 2).`,
    },
    trail: {
        title: `Trail crew Saturday`,
        ask: `Plan our trail crew Saturday from the files in Documents.`,
        answer: `Your crew plan is ready.

- **Meet:** 9:00 at the north gate, as last year.
- **Crew:** Maya and Devon at 9:00, Sam at 9:30, Priya at 10:00.
- **Tools:** 4 loppers, 3 rakes, 2 saws, 6 pairs of gloves and 1 first aid kit.
- **Weather:** dry, 58 F at 9:00 and 66 F at noon.
- **Bring:** extra water.`,
        stages: [`See who has signed up`, `Check tools and weather`, `Write the crew plan`],
    },
    crew: {
        title: `Trail crew list`,
        ask: `Send the crew list to my Documents folder`,
        answer: `Saved the crew list.`,
    },
    notes: {
        title: `Call with Maya and Devon`,
        ask: `Tidy up my notes from the call: volunteer day moves to the 14th, Devon books the van by Friday, Maya sends the sign-up sheet, check in Tuesday at 10.`,
        answer: `**Call with Maya and Devon**

- Volunteer day moves to the 14th.
- Devon books the van by Friday.
- Maya sends the sign-up sheet.
- Next check-in: Tuesday at 10.`,
    },
    deck: {
        title: `Q3 board deck`,
        ask: `Draft an outline for the Q3 board deck.`,
        answer: `1. Where we are
2. What changed this quarter
3. Budget
4. Decisions we need`,
    },
    dinner: {
        title: `Dinner on Friday`,
        ask: `Dinner for six on Friday?`,
        answer: `Lemon chicken with roast potatoes, a green salad and berry crumble.`,
    },
    bike: {
        title: `Bike tune-up`,
        ask: `A quick bike tune-up checklist, please.`,
        answer: `Check tire pressure, brake pads, chain wear and bolts.`,
    },
    bread: {
        title: `Banana bread`,
        answer: `**Banana bread**

One loaf, about 1 hour 10 minutes.

**Ingredients**

- 3 ripe bananas
- 80 g melted butter
- 150 g sugar
- 1 egg
- 190 g flour
- 1 teaspoon baking soda
- A pinch of salt

**Steps**

1. Heat the oven to 175 °C (350 °F) and butter a loaf pan.
2. Mash the bananas, then stir in the butter, sugar and egg.
3. Fold in the flour, baking soda and salt.
4. Bake for 55 to 60 minutes, until a skewer comes out clean.`,
    },
    saveChecklist: `Save this as a checklist`,
    saveNotes: `Save those notes to notes.txt in my Documents folder`,
    checklistFile: `# Garden cleanup checklist

## Clear (45 min)

- [ ] Rake leaves
- [ ] Pull dead annuals
- [ ] Bag or compost as you go

## Cut back (60 min)

- [ ] Prune broken branches
- [ ] Trim perennials to a few inches

## Beds (45 min)

- [ ] Weed
- [ ] Spread a thin layer of compost

## Wrap up (30 min)

- [ ] Sweep paths
- [ ] Clean tools
- [ ] Put away hoses

## Bring

- [ ] Gloves
- [ ] Pruners
- [ ] A rake
- [ ] Two yard bags
`,
    notesFile: `Call with Maya and Devon

- Volunteer day moves to the 14th.
- Devon books the van by Friday.
- Maya sends the sign-up sheet.
- Next check-in: Tuesday at 10.
`,
    morning: { name: `Morning summary`, prompt: `Summarize the weather and my plans for today.` },
    review: { name: `Friday review`, prompt: `List what got done this week.` },
    memories: [
        { content: `Likes short answers with a list.`, category: 'preference' },
        { content: `Keeps the trail crew's files in Documents.`, category: 'fact' },
        { content: `The volunteer day is on the 14th.`, category: 'fact' },
        { content: `Devon books the van for the volunteer day.`, category: 'fact', entity: 'Devon' },
    ],
};

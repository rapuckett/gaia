// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SampleText } from './types';

export const de: SampleText = {
    garden: {
        title: `Plan für die Gartenarbeit`,
        ask: `Hilf mir, den Gartenputz am Samstag zu planen. Wir haben etwa drei Stunden.`,
        answer: `Dieser Plan passt in drei Stunden:

1. **Aufräumen (45 Min.):** Laub harken und verblühte Sommerblumen herausziehen. Gleich einsacken oder kompostieren.
2. **Zurückschneiden (60 Min.):** abgebrochene Äste entfernen und Stauden bis auf wenige Zentimeter kürzen.
3. **Beete (45 Min.):** Unkraut jäten, dann eine dünne Schicht Kompost verteilen.
4. **Abschluss (30 Min.):** Wege fegen, Werkzeug reinigen, Schläuche wegräumen.

Bring Handschuhe, eine Gartenschere, einen Rechen und zwei Gartensäcke mit.`,
    },
    lease: {
        title: `Mietverträge im Vergleich`,
        ask: `Bei welchem dieser Mietverträge darf ich eine Katze halten?`,
        answer: `Nur in der **Maple Street**: eine Katze, mit einer einmaligen Gebühr von 300 Dollar (Maple-Street-lease.pdf, Seite 2).

In der Oak Avenue sind keine Haustiere erlaubt (Oak-Avenue-lease.pdf, Seite 2).`,
    },
    trail: {
        title: `Wegepflege am Samstag`,
        ask: `Plane unsere Wegepflege am Samstag anhand der Dateien in Dokumente.`,
        answer: `Dein Einsatzplan ist fertig.

- **Treffpunkt:** 9:00 Uhr am Nordtor, wie letztes Jahr.
- **Team:** Maya und Devon um 9:00, Sam um 9:30, Priya um 10:00 Uhr.
- **Werkzeug:** 4 Astscheren, 3 Rechen, 2 Sägen, 6 Paar Handschuhe und 1 Erste-Hilfe-Set.
- **Wetter:** trocken, 58 °F um 9:00 Uhr und 66 °F am Mittag.
- **Mitbringen:** zusätzliches Wasser.`,
        stages: [`Nachsehen, wer sich angemeldet hat`, `Werkzeug und Wetter prüfen`, `Den Einsatzplan schreiben`],
    },
    crew: {
        title: `Teamliste Wegepflege`,
        ask: `Leg die Teamliste in meinem Ordner Dokumente ab`,
        answer: `Die Teamliste ist gespeichert.`,
    },
    notes: {
        title: `Anruf mit Maya und Devon`,
        ask: `Bring meine Notizen vom Anruf in Ordnung: Freiwilligentag wird auf den 14. verschoben, Devon bucht den Transporter bis Freitag, Maya schickt die Anmeldeliste, nächster Termin Dienstag um 10.`,
        answer: `**Anruf mit Maya und Devon**

- Der Freiwilligentag wird auf den 14. verschoben.
- Devon bucht den Transporter bis Freitag.
- Maya schickt die Anmeldeliste.
- Nächster Termin: Dienstag um 10 Uhr.`,
    },
    deck: {
        title: `Vorstandspräsentation Q3`,
        ask: `Entwirf eine Gliederung für die Vorstandspräsentation zum 3. Quartal.`,
        answer: `1. Wo wir stehen
2. Was sich in diesem Quartal geändert hat
3. Budget
4. Entscheidungen, die wir brauchen`,
    },
    dinner: {
        title: `Abendessen am Freitag`,
        ask: `Abendessen für sechs am Freitag?`,
        answer: `Zitronenhähnchen mit Ofenkartoffeln, grüner Salat und Beeren-Crumble.`,
    },
    bike: {
        title: `Fahrrad-Check`,
        ask: `Bitte eine kurze Checkliste für den Fahrrad-Check.`,
        answer: `Prüfe Reifendruck, Bremsbeläge, Kettenverschleiß und Schrauben.`,
    },
    bread: {
        title: `Bananenbrot`,
        answer: `**Bananenbrot**

Ein Laib, etwa 1 Stunde 10 Minuten.

**Zutaten**

- 3 reife Bananen
- 80 g geschmolzene Butter
- 150 g Zucker
- 1 Ei
- 190 g Mehl
- 1 Teelöffel Natron
- 1 Prise Salz

**Zubereitung**

1. Den Ofen auf 175 °C vorheizen und eine Kastenform einfetten.
2. Die Bananen zerdrücken, dann Butter, Zucker und Ei unterrühren.
3. Mehl, Natron und Salz unterheben.
4. 55 bis 60 Minuten backen, bis an einem Holzstäbchen nichts mehr klebt.`,
    },
    saveChecklist: `Als Checkliste speichern`,
    saveNotes: `Speichere die Notizen als notes.txt in meinem Ordner Dokumente`,
    checklistFile: `# Checkliste für den Gartenputz

## Aufräumen (45 Min.)

- [ ] Laub harken
- [ ] Verblühte Sommerblumen herausziehen
- [ ] Gleich einsacken oder kompostieren

## Zurückschneiden (60 Min.)

- [ ] Abgebrochene Äste entfernen
- [ ] Stauden bis auf wenige Zentimeter kürzen

## Beete (45 Min.)

- [ ] Unkraut jäten
- [ ] Eine dünne Schicht Kompost verteilen

## Abschluss (30 Min.)

- [ ] Wege fegen
- [ ] Werkzeug reinigen
- [ ] Schläuche wegräumen

## Mitbringen

- [ ] Handschuhe
- [ ] Gartenschere
- [ ] Rechen
- [ ] Zwei Gartensäcke
`,
    notesFile: `Anruf mit Maya und Devon

- Der Freiwilligentag wird auf den 14. verschoben.
- Devon bucht den Transporter bis Freitag.
- Maya schickt die Anmeldeliste.
- Nächster Termin: Dienstag um 10 Uhr.
`,
    morning: { name: `Morgenüberblick`, prompt: `Fasse das Wetter und meine Pläne für heute zusammen.` },
    review: { name: `Freitagsrückblick`, prompt: `Liste auf, was diese Woche erledigt wurde.` },
    memories: [
        { content: `Mag kurze Antworten mit einer Liste.`, category: 'preference' },
        { content: `Bewahrt die Dateien für die Wegepflege in Dokumente auf.`, category: 'fact' },
        { content: `Der Freiwilligentag ist am 14.`, category: 'fact' },
        { content: `Devon bucht den Transporter für den Freiwilligentag.`, category: 'fact', entity: 'Devon' },
    ],
};

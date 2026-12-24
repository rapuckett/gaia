// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SampleText } from './types';

export const es419: SampleText = {
    garden: {
        title: `Plan para limpiar el jardín`,
        ask: `Ayúdame a planear la limpieza del jardín del sábado. Tenemos unas tres horas.`,
        answer: `Este plan cabe en tres horas:

1. **Despejar (45 min):** rastrilla las hojas y arranca las plantas anuales secas. Embolsa o composta sobre la marcha.
2. **Podar (60 min):** corta las ramas rotas y recorta las perennes a pocos centímetros.
3. **Canteros (45 min):** quita la maleza y esparce una capa fina de compost.
4. **Cierre (30 min):** barre los caminos, limpia las herramientas y guarda las mangueras.

Lleva guantes, tijeras de podar, un rastrillo y dos bolsas de jardín.`,
    },
    lease: {
        title: `Comparación de contratos`,
        ask: `¿Cuál de estos contratos de alquiler me permite tener un gato?`,
        answer: `Solo el de **Maple Street**: un gato, con un cargo único de 300 dólares (Maple-Street-lease.pdf, página 2).

El de Oak Avenue no permite mascotas (Oak-Avenue-lease.pdf, página 2).`,
    },
    trail: {
        title: `Cuadrilla del sábado`,
        ask: `Planea la cuadrilla de senderos del sábado con los archivos de Documentos.`,
        answer: `El plan de la cuadrilla está listo.

- **Encuentro:** 9:00 en la entrada norte, como el año pasado.
- **Cuadrilla:** Maya y Devon a las 9:00, Sam a las 9:30 y Priya a las 10:00.
- **Herramientas:** 4 tijeras de podar grandes, 3 rastrillos, 2 sierras, 6 pares de guantes y 1 botiquín.
- **Clima:** seco, 58 °F a las 9:00 y 66 °F al mediodía.
- **Llevar:** agua de más.`,
        stages: [`Ver quién se inscribió`, `Revisar herramientas y clima`, `Escribir el plan de la cuadrilla`],
    },
    crew: {
        title: `Lista de la cuadrilla`,
        ask: `Envía la lista de la cuadrilla a mi carpeta Documentos`,
        answer: `Guardé la lista de la cuadrilla.`,
    },
    notes: {
        title: `Llamada con Maya y Devon`,
        ask: `Ordena mis notas de la llamada: el día de voluntariado pasa al 14, Devon reserva la camioneta antes del viernes, Maya envía la hoja de inscripción, reunión el martes a las 10.`,
        answer: `**Llamada con Maya y Devon**

- El día de voluntariado pasa al 14.
- Devon reserva la camioneta antes del viernes.
- Maya envía la hoja de inscripción.
- Próxima reunión: martes a las 10.`,
    },
    deck: {
        title: `Presentación del T3`,
        ask: `Haz un esquema para la presentación del tercer trimestre al directorio.`,
        answer: `1. Dónde estamos
2. Qué cambió este trimestre
3. Presupuesto
4. Decisiones que necesitamos`,
    },
    dinner: {
        title: `Cena del viernes`,
        ask: `¿Cena para seis el viernes?`,
        answer: `Pollo al limón con papas al horno, ensalada verde y crumble de frutos rojos.`,
    },
    bike: {
        title: `Ajuste de la bicicleta`,
        ask: `Una lista rápida para ajustar la bicicleta, por favor.`,
        answer: `Revisa la presión de las llantas, las pastillas de freno, el desgaste de la cadena y los tornillos.`,
    },
    bread: {
        title: `Pan de plátano`,
        answer: `**Pan de plátano**

Un pan, cerca de 1 hora y 10 minutos.

**Ingredientes**

- 3 plátanos maduros
- 80 g de mantequilla derretida
- 150 g de azúcar
- 1 huevo
- 190 g de harina
- 1 cucharadita de bicarbonato de sodio
- 1 pizca de sal

**Pasos**

1. Calienta el horno a 175 °C y engrasa un molde para pan.
2. Machaca los plátanos y mezcla con la mantequilla, el azúcar y el huevo.
3. Incorpora la harina, el bicarbonato y la sal.
4. Hornea de 55 a 60 minutos, hasta que un palillo salga limpio.`,
    },
    saveChecklist: `Guardar como lista de tareas`,
    saveNotes: `Guarda esas notas en notes.txt en mi carpeta Documentos`,
    checklistFile: `# Lista para limpiar el jardín

## Despejar (45 min)

- [ ] Rastrillar las hojas
- [ ] Arrancar las plantas anuales secas
- [ ] Embolsar o compostar sobre la marcha

## Podar (60 min)

- [ ] Cortar las ramas rotas
- [ ] Recortar las perennes a pocos centímetros

## Canteros (45 min)

- [ ] Quitar la maleza
- [ ] Esparcir una capa fina de compost

## Cierre (30 min)

- [ ] Barrer los caminos
- [ ] Limpiar las herramientas
- [ ] Guardar las mangueras

## Llevar

- [ ] Guantes
- [ ] Tijeras de podar
- [ ] Un rastrillo
- [ ] Dos bolsas de jardín
`,
    notesFile: `Llamada con Maya y Devon

- El día de voluntariado pasa al 14.
- Devon reserva la camioneta antes del viernes.
- Maya envía la hoja de inscripción.
- Próxima reunión: martes a las 10.
`,
    morning: { name: `Resumen de la mañana`, prompt: `Resume el clima y mis planes para hoy.` },
    review: { name: `Repaso del viernes`, prompt: `Haz una lista de lo que se hizo esta semana.` },
    memories: [
        { content: `Prefiere respuestas cortas con una lista.`, category: 'preference' },
        { content: `Guarda los archivos de la cuadrilla en Documentos.`, category: 'fact' },
        { content: `El día de voluntariado es el 14.`, category: 'fact' },
        { content: `Devon reserva la camioneta para el día de voluntariado.`, category: 'fact', entity: 'Devon' },
    ],
};

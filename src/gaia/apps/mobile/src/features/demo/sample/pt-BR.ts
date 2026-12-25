// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SampleText } from './types';

export const ptBR: SampleText = {
    garden: {
        title: `Plano de limpeza do jardim`,
        ask: `Me ajude a planejar a limpeza do jardim no sábado. Temos cerca de três horas.`,
        answer: `Este plano cabe em três horas:

1. **Limpar (45 min):** junte as folhas com o ancinho e arranque as plantas anuais secas. Ensaque ou faça compostagem no caminho.
2. **Podar (60 min):** corte os galhos quebrados e apare as perenes a poucos centímetros.
3. **Canteiros (45 min):** tire o mato e espalhe uma camada fina de composto.
4. **Finalizar (30 min):** varra os caminhos, limpe as ferramentas e guarde as mangueiras.

Leve luvas, tesoura de poda, um ancinho e dois sacos de jardim.`,
    },
    lease: {
        title: `Comparação de contratos`,
        ask: `Qual destes contratos de aluguel me deixa ter um gato?`,
        answer: `Só o da **Maple Street**: um gato, com uma taxa única de 300 dólares (Maple-Street-lease.pdf, página 2).

O da Oak Avenue não permite animais (Oak-Avenue-lease.pdf, página 2).`,
    },
    trail: {
        title: `Mutirão da trilha no sábado`,
        ask: `Planeje o mutirão da trilha no sábado com os arquivos em Documentos.`,
        answer: `O plano do mutirão está pronto.

- **Encontro:** 9:00 no portão norte, como no ano passado.
- **Equipe:** Maya e Devon às 9:00, Sam às 9:30 e Priya às 10:00.
- **Ferramentas:** 4 podões, 3 ancinhos, 2 serras, 6 pares de luvas e 1 kit de primeiros socorros.
- **Tempo:** seco, 58 °F às 9:00 e 66 °F ao meio-dia.
- **Levar:** água extra.`,
        stages: [`Ver quem se inscreveu`, `Conferir ferramentas e tempo`, `Escrever o plano do mutirão`],
    },
    crew: {
        title: `Lista do mutirão`,
        ask: `Envie a lista do mutirão para a minha pasta Documentos`,
        answer: `Salvei a lista do mutirão.`,
    },
    notes: {
        title: `Ligação com Maya e Devon`,
        ask: `Organize minhas anotações da ligação: o dia de voluntariado passa para o dia 14, Devon reserva a van até sexta, Maya envia a ficha de inscrição, conversa na terça às 10h.`,
        answer: `**Ligação com Maya e Devon**

- O dia de voluntariado passa para o dia 14.
- Devon reserva a van até sexta.
- Maya envia a ficha de inscrição.
- Próxima conversa: terça às 10h.`,
    },
    deck: {
        title: `Apresentação do T3`,
        ask: `Faça um esboço da apresentação do terceiro trimestre para o conselho.`,
        answer: `1. Onde estamos
2. O que mudou neste trimestre
3. Orçamento
4. Decisões de que precisamos`,
    },
    dinner: {
        title: `Jantar na sexta`,
        ask: `Jantar para seis na sexta?`,
        answer: `Frango ao limão com batatas assadas, salada verde e crumble de frutas vermelhas.`,
    },
    bike: {
        title: `Revisão da bicicleta`,
        ask: `Uma lista rápida para revisar a bicicleta, por favor.`,
        answer: `Confira a pressão dos pneus, as pastilhas de freio, o desgaste da corrente e os parafusos.`,
    },
    bread: {
        title: `Pão de banana`,
        answer: `**Pão de banana**

Um pão, cerca de 1 hora e 10 minutos.

**Ingredientes**

- 3 bananas maduras
- 80 g de manteiga derretida
- 150 g de açúcar
- 1 ovo
- 190 g de farinha de trigo
- 1 colher de chá de bicarbonato de sódio
- 1 pitada de sal

**Modo de preparo**

1. Aqueça o forno a 175 °C e unte uma forma de pão.
2. Amasse as bananas e misture a manteiga, o açúcar e o ovo.
3. Junte a farinha, o bicarbonato e o sal.
4. Asse por 55 a 60 minutos, até um palito sair limpo.`,
    },
    saveChecklist: `Salvar como lista de tarefas`,
    saveNotes: `Salve essas anotações em notes.txt na minha pasta Documentos`,
    checklistFile: `# Lista para limpar o jardim

## Limpar (45 min)

- [ ] Juntar as folhas com o ancinho
- [ ] Arrancar as plantas anuais secas
- [ ] Ensacar ou fazer compostagem no caminho

## Podar (60 min)

- [ ] Cortar os galhos quebrados
- [ ] Aparar as perenes a poucos centímetros

## Canteiros (45 min)

- [ ] Tirar o mato
- [ ] Espalhar uma camada fina de composto

## Finalizar (30 min)

- [ ] Varrer os caminhos
- [ ] Limpar as ferramentas
- [ ] Guardar as mangueiras

## Levar

- [ ] Luvas
- [ ] Tesoura de poda
- [ ] Um ancinho
- [ ] Dois sacos de jardim
`,
    notesFile: `Ligação com Maya e Devon

- O dia de voluntariado passa para o dia 14.
- Devon reserva a van até sexta.
- Maya envia a ficha de inscrição.
- Próxima conversa: terça às 10h.
`,
    morning: { name: `Resumo da manhã`, prompt: `Resuma o tempo e os meus planos para hoje.` },
    review: { name: `Revisão de sexta`, prompt: `Liste o que foi feito nesta semana.` },
    memories: [
        { content: `Gosta de respostas curtas com uma lista.`, category: 'preference' },
        { content: `Guarda os arquivos do mutirão em Documentos.`, category: 'fact' },
        { content: `O dia de voluntariado é no dia 14.`, category: 'fact' },
        { content: `Devon reserva a van para o dia de voluntariado.`, category: 'fact', entity: 'Devon' },
    ],
};

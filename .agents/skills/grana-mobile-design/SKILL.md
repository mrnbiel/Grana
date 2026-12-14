---
name: grana-mobile-design
description: "Projete, reprojete ou revise a experiência mobile do Grana: fluxos financeiros, navegação por toque, design system, protótipo navegável e polimento visual para Android e iPhone. Use para pedidos de telas, UX/UI, redesign ou experiência mais profissional no celular; não para tarefas de banco, infra ou desktop sem relação com mobile."
---

# Grana · Design mobile

Entregue uma experiência de controle financeiro feita para uso com uma mão. O primeiro minuto deve responder: quanto tenho neste mês, o que vence agora e como registrar um movimento. Use português do Brasil, valores em BRL e dados inteiramente fictícios no protótipo.

## 1. Inventarie antes de desenhar

- Leia o Grana real para identificar telas, permissões, fluxos e estados; transforme a interface anterior em mapa funcional, não em referência visual obrigatória. Não omita recurso: para cada função existente, indique tela, componente ou motivo de uma proposta de mudança.
- Comece pela arquitetura alinhada: **Início · Movimentos · Planejar · Mais**, barra inferior com ícone e rótulo, sem sidebar no celular. **Novo lançamento** é ação separada, ao alcance do polegar; Cartões/Faturas a um toque em Movimentos. Mudança nessas prioridades exige justificar com um fluxo comparado, não preferência estética.
- Modele em cinco jornadas: entrar/recuperar conta; entender o mês e lançar despesa; administrar fatura/parcelas/fixas; planejar e consultar; gerir conta e arquivos. Preserve gráficos, categorias, metas/aportes, orçamentos, calendário, avisos, simuladores e administração restrita no mapa. Relacione os estados necessários de carregamento, zero/sem resultados, erro, offline, privacidade, expiração e ação destrutiva.

## 2. Dirija a arte, não replique um painel web

- Explore dois caminhos visuais pequenos e recomende apenas um com razão concreta. Ponto de partida, não regra: **extrato editorial escuro**, superfícies grafite e violeta para ação/seleção; explore variação clara somente se melhorar a leitura. Evite sequência de cartões idênticos, bordas em todo bloco, excesso de chips ou etiquetas, gradientes decorativos, sombras pesadas e grandes vazios sem intenção.
- Use hierarquia: uma cifra dominante de saldo e uma ação principal por tela; próximos compromissos e lista vêm por relevância. Separe saldo realizado de valor previsto e crédito disponível. Números tabulares, rótulos curtos, espaços regulares, ícones da mesma família. Verde/vermelho podem complementar sinal, texto ou ícone, nunca substituí-los.
- Crie tokens semânticos de cor, tipografia, espaço, raio e movimento e uma amostra real dos componentes: barra, lista monetária, seletor de período, formulário, folha inferior, alerta e confirmação. Formulário com teclado numérico para valor, rótulos persistentes, erro no campo e recuperação sem perder o rascunho. Preserve o contexto ao voltar de filtro/detalhe.
- Teste a composição sem moldura do telefone nas larguras de referência 360, 393 e 430; não diminua texto para caber. Valide teclado, áreas seguras, rótulos longos, texto ampliado (200% em web), navegação por foco/leitor de tela quando o meio permitir e redução de movimento. Alvos de toque: 48 dp no Android / 44 pt no iOS como metas de projeto (48 CSS px em demo web). Busque WCAG 2.2 AA, incluindo contraste de texto comum ≥4,5:1. Não declare teste de acessibilidade que não executou.

## 3. Mostre o app em uso antes de implementá-lo

- Na fase de prototipagem, use uma **prévia isolada e navegável**, com dados simulados; nada de copiar sessões, credenciais ou dados do Supabase. Não modifique frontend de produção, schema, RLS, autenticação, deploy ou branch principal para desenhar uma proposta. Não trate autorização para refazer o protótipo como autorização de lançamento ou de stack.
- Priorize a revisão no celular com uma capa curta, capturas finais e os caminhos clicáveis. O inventário completo pode ir num segundo nível; não substitua a experiência navegável por uma sequência longa de pranchas parecidas. Explicite o que é simulado, quais telas ainda não têm interação e o que precisa de decisão.
- Registre previsão e realizado separadamente. Teste sintético: compra de R$ 10,01 em 2 parcelas vira R$ 5,00 em janeiro e R$ 5,01 em fevereiro; pagar janeiro diminui o saldo em R$ 5,00 uma vez, e fevereiro continua previsto. Num orçamento de R$ 10,00 da mesma categoria, o consumo fica em 50%. Valide as regras no código antes de usá-las como promessa do produto. Não simule gravação bem-sucedida sem confirmação.
- Explique confirmações destrutivas com item e consequência; use estado pendente e retorno sem duplicação; nunca deixe a visão Admin acessível em conta comum. Na implementação autorizada, o servidor continua impondo permissões; esconder um menu não é autorização.
- Só após aprovação explícita, decida entre PWA, empacotamento e app dedicado pelos requisitos de distribuição, links de autenticação e integração nativa. O design não decide a stack por si só.

## Critérios para aprovar a entrega

1. Os quatro destinos e Novo lançamento são encontráveis, sem duplicação desnecessária.
2. As três rotas essenciais funcionam em sequência: entender o mês; lançar e localizar despesa; conferir o efeito de pagar uma parcela.
3. Uma identidade coerente aparece nas telas principais e nos estados de erro, vazio e privacidade. As capturas em largura real mostram tipografia, contraste e áreas seguras sem corte.
4. Há mapa de funções e estados, evidência dos testes que realmente rodaram e explicação concisa do antes/depois. Nenhum dado real e nenhuma mudança de produção na fase visual.

## Referências

- [Android: acessibilidade em interfaces mobile](https://developer.android.com/design/ui/mobile/guides/foundations/accessibility)
- [Apple: barras de abas](https://developer.apple.com/design/human-interface-guidelines/tab-bars)
- [W3C: WCAG 2.2](https://www.w3.org/TR/WCAG22/)

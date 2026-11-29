# Validação da Etapa 2

Use o projeto Supabase de teste e uma cópia local do frontend apontada para esse projeto. Os testes SQL usam lançamentos fictícios e encerram com `ROLLBACK`.

## Ordem

1. Confirme que `202611290001_transacoes.sql` já foi aplicada. Execute `teste_etapa_1.sql` para verificar a integração anterior.
2. Aplique `202611290002_categorias.sql` e execute `teste_categorias_etapa_2.sql`.
3. Aplique `202611290003_recorrencias.sql` e execute `teste_recorrencias_etapa_2.sql`.
4. Execute `node tools/build.cjs` e `node tools/check.cjs` e teste a cópia local do frontend. Cada SQL de teste deve retornar uma linha iniciada por `PASSOU`.

O índice de categorias requer nomes únicos por conta e tipo, considerando capitalização e espaços externos. O índice de transações requer no máximo um lançamento existente por ocorrência. Se a criação de um índice falhar, revise os registros em conflito no projeto de teste. A migração inteira é revertida nesse caso.

## Testes no navegador

1. Entre em uma conta de teste com dados locais conhecidos. Compare as categorias, receitas fixas, despesas fixas e lançamentos antes e depois da atualização. Recarregue duas vezes e confira que nenhuma categoria, regra ou confirmação foi duplicada.
2. Crie uma categoria por **Crie a sua categoria!** com uma despesa em preenchimento. Confira que a nova categoria vem selecionada e o restante da despesa é preservado. Renomeie a categoria e confira formulário, filtros, transação e orçamento já associado ao nome anterior. Oculte a categoria e verifique que os lançamentos e orçamentos continuam disponíveis.
3. Registre uma receita fixa e uma despesa fixa fictícias com vencimento dia 31. Selecione fevereiro de 2028, confirme ambas e verifique o dia 29 e os centavos. Confira o saldo, gráficos, avisos e calendário. Selecione dezembro e janeiro e confirme que as marcações pertencem aos meses corretos.
4. Abra a mesma conta e mês em dois navegadores. Confirme a mesma ocorrência quase simultaneamente e recarregue ambos. Deve haver um único lançamento. Desmarque um mês e confira que o lançamento correspondente desaparece nos dois após recarregar.
5. Edite o valor mensal e confirme outro mês. O lançamento anterior deve manter o valor original. Arquive a recorrência e verifique que os lançamentos confirmados permanecem. Restaure uma cópia do backup antigo em um navegador de teste já migrado e confira que o arquivamento e os cancelamentos permanecem.
6. Desconecte a rede durante o cadastro ou a confirmação e repita após reconectar. Confira preservação do formulário, ausência de sucesso durante o erro e apenas um lançamento confirmado. Faça logout e confirme que outra conta de teste não vê as categorias e recorrências da primeira.
7. Pague e desmarque uma parcela de cartão. Confira que ela continua no fluxo local de cartões e gera um único lançamento. Verifique também os orçamentos e o calendário.

A importação associa uma competência automaticamente quando há um único lançamento legado com o identificador local correspondente. Marcas locais sem lançamento, lançamentos ambíguos e divergências com competências remotas exigem revisão. Os dados locais permanecem no backup do navegador. A edição pelo formulário altera o valor mensal e preserva as competências já confirmadas.

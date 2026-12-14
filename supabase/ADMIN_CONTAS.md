# Administração de contas no Grana

Em **Administração**, a conta autorizada vê uma lista paginada de contas de e-mail ativas no cadastro, da mais recente para a mais antiga. O painel mostra apenas endereço de e-mail, data de criação e estado de confirmação do e-mail. Trata-se de uma consulta sem ações para alterar as contas e sem acesso a CPF, perfis, senhas ou finanças. “A confirmar” indica que a confirmação não consta no cadastro, não que uma mensagem foi entregue.

## Aplicação e acesso

1. Aplicar `migrations/202612140001_admin_contas.sql` no projeto autorizado. A migração, por si só, não promove ninguém.
2. Um operador autorizado do projeto verifica o UUID da conta confirmada e registra esse UUID em `grana_admin_private.admins` pelo SQL Editor. Para revogar, remova apenas o registro correspondente dessa tabela; isso não exclui a conta.
3. A pessoa usa o login normal do Grana e abre **Administração**. Se já estiver logada, basta atualizar a página para conferir a permissão novamente.

Somente as duas funções necessárias ficam expostas como RPC de usuário autenticado. Elas não são funções privilegiadas; a leitura mínima e a verificação de acesso ocorrem em funções internas de schema não exposto. A tabela de permissões não é acessível pelo aplicativo. Não adicione `grana_admin_private` à lista de schemas expostos do PostgREST nem conceda acesso às tabelas de autenticação a clientes.

## Verificação

- `node tools/build.cjs`
- `node tools/check.cjs`
- `node --test tools/teste-admin-contas.cjs`
- No Supabase, validar em transação que uma sessão administrativa recebe somente os três campos e que uma conta comum ou sem sessão não recebe registros nem pode promover a si mesma.

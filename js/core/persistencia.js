const SESSION_CHANGED = 'GRANA_SESSION_CHANGED';

function persistenceError(message, cause) {
  const detail = typeof cause?.message === 'string' ? cause.message.trim() : '';
  const error = new Error(detail ? `${message} ${detail}${cause?.code ? ` (código ${cause.code})` : ''}` : message);
  error.cause = cause;
  error.code = cause?.code;
  return error;
}

function createPersistence(db = window.granaDB) {
  let epoch = 0;
  let activeUserId = null;
  const invalidate = () => { epoch += 1; activeUserId = null; };
  db?.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (activeUserId && session?.user?.id !== activeUserId)) invalidate();
  });
  async function context() {
    if (!db) throw persistenceError('O Supabase não está disponível.');
    const { data, error } = await db.auth.getSession();
    if (error) throw persistenceError('Não foi possível validar sua sessão.', error);
    const userId = data.session?.user?.id;
    if (!userId) throw persistenceError('Sua sessão expirou. Entre novamente.', { code: 'AUTH_REQUIRED' });
    if (activeUserId && activeUserId !== userId) invalidate();
    activeUserId = userId;
    return { userId, ticket: epoch };
  }
  const assertCurrent = ({ userId, ticket }) => {
    if (ticket !== epoch || userId !== activeUserId || userId !== window.granaUserId) {
      throw persistenceError('Sua sessão mudou durante a operação. Tente novamente.', { code: SESSION_CHANGED });
    }
  };
  async function run(action, message) {
    const ctx = await context();
    assertCurrent(ctx);
    const result = await action(ctx);
    assertCurrent(ctx);
    if (result?.error) throw persistenceError(message, result.error);
    return result?.data;
  }
  return {
    invalidate,
    select(table, columns = '*', configure = query => query) {
      return run(({ userId }) => configure(db.from(table).select(columns).eq('usuario_id', userId), userId), 'Não foi possível carregar os dados.');
    },
    insert(table, values, columns = '*') {
      return run(({ userId }) => db.from(table).insert({ ...values, usuario_id: userId }).select(columns).single(), 'Não foi possível salvar os dados.');
    },
    update(table, id, values, columns = '*') {
      return run(({ userId }) => db.from(table).update(values).eq('usuario_id', userId).eq('id', id).select(columns).single(), 'Não foi possível atualizar os dados.');
    },
    remove(table, id) {
      return run(({ userId }) => db.from(table).delete().eq('usuario_id', userId).eq('id', id).select('id').maybeSingle(), 'Não foi possível excluir os dados.');
    },
    rpc(name, args) {
      return run(({ userId }) => db.rpc(name, { ...args, conta: userId }), 'Não foi possível confirmar a operação no Supabase.');
    }
  };
}

const persistence = createPersistence();
export { SESSION_CHANGED, createPersistence, persistence };

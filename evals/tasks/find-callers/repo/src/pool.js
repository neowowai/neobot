const rows = (sql) => (sql.startsWith("SET") ? [] : [{ "?column?": 1 }]);

export async function connect() {
  return { query: async (sql) => rows(sql), release() {} };
}

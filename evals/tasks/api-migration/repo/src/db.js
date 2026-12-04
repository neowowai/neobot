export class DatabaseError extends Error {
  constructor(message) {
    super(message);
    this.name = "DatabaseError";
  }
}

const tables = new Map();
let offline = false;

export function seed(table, rows) {
  tables.set(table, new Map(rows.map((row) => [row.id, { ...row }])));
}

export function setOffline(value) {
  offline = value;
}

export function lookup(table, id, callback) {
  setImmediate(() => {
    if (offline) return callback(new DatabaseError("database is offline"));
    const row = tables.get(table)?.get(id);
    callback(null, row ? { ...row } : null);
  });
}

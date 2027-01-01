import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/**
 * A connection to the real test database that can lose the answer to one commit:
 * the database carries it out, and the connection breaks before we hear so.
 *
 * It reads just enough of the PostgreSQL protocol to know which statement runs.
 * Point DATABASE_URL at `url` before anything opens the pool.
 */
export async function lossyDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  const sockets = new Set<Socket>();
  let watched: RegExp | null = null;
  let thenDown = false;
  let down = false;
  let lost = 0;

  const server = createServer((client) => {
    const database = connect(Number(target.port || 5432), target.hostname);
    const close = () => { client.destroy(); database.destroy(); };
    for (const socket of [client, database]) {
      sockets.add(socket);
      socket.on("error", close);
      socket.on("close", () => { sockets.delete(socket); close(); });
    }

    const prepared = new Map<string, string>();
    let pending = Buffer.alloc(0);
    let greeted = false; // the first message has no type byte
    let inTransaction = false;
    let seen = false; // the watched statement ran and is not committed yet
    let losing = false; // this answer is not passed on

    const ran = (text: string) => {
      // The driver's own question on a new connection is answered: left without one, it tries again for ever.
      if (down && !text.includes("pg_catalog.pg_type")) return close();
      if (/^\s*begin/i.test(text)) inTransaction = true;
      if (watched?.test(text)) seen = true;
      if (/^\s*(commit|rollback)\s*;?\s*$/i.test(text)) {
        inTransaction = false;
        if (/rollback/i.test(text)) seen = false;
      }
      if (!seen || inTransaction) return;
      seen = false;
      watched = null;
      losing = true;
    };
    client.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        const head = greeted ? 1 : 0;
        if (pending.length < head + 4) break;
        const size = head + pending.readInt32BE(head);
        if (pending.length < size) break;
        const message = pending.subarray(0, size);
        pending = pending.subarray(size);
        if (greeted) {
          const words = message.subarray(5).toString("latin1").split("\0");
          const type = String.fromCharCode(message[0]!);
          if (type === "Q") ran(words[0]!);
          if (type === "P") prepared.set(words[0]!, words[1]!);
          if (type === "B") ran(prepared.get(words[1]!) ?? "");
        }
        greeted = true;
      }
      if (!database.destroyed) database.write(chunk);
    });
    database.on("data", (chunk) => {
      if (!losing) return void client.write(chunk);
      // ReadyForQuery: the database is done with it, and only we do not know.
      if (chunk.length < 6 || chunk[chunk.length - 6] !== 0x5a) return;
      lost += 1;
      if (!thenDown) return close();
      down = true;
      for (const socket of sockets) socket.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as AddressInfo).port);
  return {
    url: url.toString(),
    /** Loses the answer to the next commit of a statement like this one. `thenDown`: every statement after that breaks its connection, until `heal`. */
    loseNext(statement: RegExp, options: { thenDown?: boolean } = {}) {
      watched = statement;
      thenDown = options.thenDown ?? false;
    },
    heal() { watched = null; down = false; },
    lost: () => lost,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

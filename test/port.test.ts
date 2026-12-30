// A share of the shared tests is started again where its port was taken before it listened (port.ts).
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
import { test } from "node:test";
import { againWhileTaken, freePort } from "./port.ts";

const listen = async (port: number) => {
  const server = net.createServer().listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
};
const portOf = (server: net.Server) => (server.address() as net.AddressInfo).port;

test("a start that finds its port taken is made again, three times at most", async () => {
  const taken = await listen(0);
  try {
    const picks = [portOf(taken)];
    const got = await againWhileTaken(async () => listen(picks.shift() ?? (await freePort())));
    assert.notEqual(portOf(got), portOf(taken));
    got.close();

    let tries = 0;
    await assert.rejects(
      againWhileTaken(() => (tries++, listen(portOf(taken)))),
      /EADDRINUSE/,
    );
    assert.equal(tries, 4);

    // anything else that goes wrong is said at once
    tries = 0;
    await assert.rejects(
      againWhileTaken(async () => Promise.reject(new Error(`no gateway ${++tries}`))),
      /no gateway 1/,
    );
    assert.equal(tries, 1);
  } finally {
    taken.close();
  }
});

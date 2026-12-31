// A port for an e2e's server: the OS's pick. A random one in a fixed range clashed when two test files ran at once
// (npm test runs two) or another checkout's tests ran on the machine: "cannot listen on port …: Address already in use".
import "./ownFolders.ts";
import net from "node:net";

export const freePort = () =>
  new Promise<number>((ok, no) => {
    const srv = net
      .createServer()
      .once("error", no)
      .listen(0, "127.0.0.1", () => {
        const { port } = srv.address() as net.AddressInfo;
        srv.close(() => ok(port));
      });
  });

/** What `start` makes, started again while it fails with EADDRINUSE, three times at most: another program can take a
 *  port between freePort and the listen on it (a share listens only once its apps have started). For a `start` that
 *  picks its port anew each time. */
export async function againWhileTaken<T>(start: () => Promise<T>): Promise<T> {
  for (let again = 0; ; again++) {
    try {
      return await start();
    } catch (e) {
      if (again === 3 || !String(e).includes("EADDRINUSE")) throw e;
    }
  }
}

// A port for an e2e's server: the OS's pick. A random one in a fixed range clashed when two test files ran at once
// (npm test runs two) or another checkout's tests ran on the machine: "cannot listen on port …: Address already in use".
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

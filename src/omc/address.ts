/** The socket of the server a page came from, under the page's own folder: a shared hub's page is under
 *  /h/<hub>/articula/, over https, and its server answers there alone. */
export function socketOf(page: string): string {
  const { protocol, host, pathname } = new URL(".", page);
  return `${protocol === "https:" ? "wss" : "ws"}://${host}${pathname === "/" ? "" : pathname}`;
}

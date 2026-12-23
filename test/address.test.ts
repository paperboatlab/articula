// The page's server is where the page came from, under the page's own folder.
import assert from "node:assert/strict";
import { test } from "node:test";
import { socketOf } from "../src/omc/address.ts";

test("the socket of the desktop's page is the server's root, as before", () => {
  assert.equal(socketOf("http://localhost:30472/"), "ws://localhost:30472");
  assert.equal(socketOf("http://localhost:30472/index.html?open=a.mo#x"), "ws://localhost:30472");
});

test("a shared hub's page reaches its server under the hub's own address, over https too", () => {
  assert.equal(socketOf("http://host:8080/h/furuta/articula/"), "ws://host:8080/h/furuta/articula/");
  assert.equal(socketOf("https://host/h/furuta/articula/?open=a.mo"), "wss://host/h/furuta/articula/");
});

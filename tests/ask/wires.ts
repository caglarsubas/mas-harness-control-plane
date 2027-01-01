// Connections in memory in place of ports: the offline check lets no test open one, not even on 127.0.0.1.
import type { RequestOptions, request } from "node:http";
import { duplexPair, type Duplex } from "node:stream";

type Take = (socket: Duplex) => void;
const FIRST = 8_000;
const services: Take[] = [];

/** Gives a made-up service an address that only requests from requestOver reach. */
export function wire(take: Take): string {
  return `http://127.0.0.1:${FIRST + services.push(take) - 1}`;
}

/** node:http's own request, with a connection to a service from here. */
export const requestOver = (real: typeof request) => (address: string, { agent: _agent, ...options }: RequestOptions, done: Parameters<typeof request>[1]) => {
  const take = services[Number(new URL(address).port) - FIRST];
  if (!take) throw new Error(`nothing made up at ${address}`);
  return real(address, {
    ...options,
    createConnection: () => {
      const [here, there] = duplexPair();
      take(there);
      return here;
    },
  }, done);
};

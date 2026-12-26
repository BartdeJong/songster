import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

const VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|tailscale|zerotier|vpn|loopback|bluetooth/i;

/** IPv4 addresses that other devices at home could use to reach this PC. */
export function lanAddresses() {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    list
      .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
      .map((a) => ({ name, address: a.address, virtual: VIRTUAL.test(name) })),
  ).sort((a, b) => a.virtual - b.virtual);
}

/** Asks Windows which address it uses for outgoing traffic. Nothing is sent. */
function defaultAddress() {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    const finish = (value) => {
      socket.close();
      resolve(value);
    };
    socket.once('error', () => finish(null));
    socket.connect(9, '192.0.2.1', () => finish(socket.address().address));
  });
}

export async function bestAddress() {
  const list = lanAddresses();
  const preferred = await defaultAddress();
  const match = list.find((a) => a.address === preferred && !a.virtual);
  return (match ?? list[0])?.address ?? '127.0.0.1';
}

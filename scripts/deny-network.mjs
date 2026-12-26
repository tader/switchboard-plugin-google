// These checks run in a dedicated Node process. Never fall back to a real transport.
import {syncBuiltinESMExports} from 'node:module';
import dns from 'node:dns/promises';
import {Socket} from 'node:net';

const blocked=()=>{throw Error('Network disabled for this fixture')};
dns.lookup=blocked;
Socket.prototype.connect=blocked;
globalThis.fetch=blocked;
syncBuiltinESMExports();

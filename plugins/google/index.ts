// The host owns account and destination selection, credentials and transport.
export default function describe(_ctx: unknown, args: { action: string }) {
  if (args.action !== 'describe') throw Error('Unsupported action');
  return { name: 'Google APIs' };
}

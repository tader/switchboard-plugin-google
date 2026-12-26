// Switchboard handles authentication and requests using the approved manifest.
export default function describe(_ctx: unknown, args: { action: string }) {
  if (args.action !== 'describe') throw new Error('Unsupported action');
  return { name: 'Google Sheets' };
}

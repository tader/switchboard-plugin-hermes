// The isolated worker has no credentials, storage or gateway transport.
export default function describe(_ctx, args) {
  if (args.action !== 'describe') throw Error('Unsupported worker operation');
  return { name: 'Hermes Agent gateway' };
}

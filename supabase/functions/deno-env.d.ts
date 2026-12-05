// The part of the Deno runtime the Edge Functions use, so `tsc` in the app checks them too.
declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
}

/** What a failure may put in the server log: a short identifier code (such as
 * a PostgREST code), never free text a thrower chose. */
export function logCode(error:unknown):string{
  const code=(error as {code?:unknown}|null)?.code;
  return typeof code==='string'&&/^[A-Za-z0-9_]{1,32}$/.test(code)?code:'request_failure';
}

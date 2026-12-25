import {fetchWithSignals} from './cancellable-fetch';
import { cookies, headers } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { PERSON_HEADER } from "@/lib/auth/fetch-as";
import { storedSessionOwner } from "@/lib/auth/stored-session-owner";

export async function createClient(signal?: AbortSignal) {
  const cookieStore = await cookies();
  // The page names who a request is from. With anyone else's sign-in it counts as signed out, for every route at once.
  const from = (await headers()).get(PERSON_HEADER);
  const signedIn = from ? storedSessionOwner(cookieStore.getAll().map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join("; ")) : null;
  const another = signedIn !== null && signedIn !== from;
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      ...(signal ? {global: {fetch: (input: RequestInfo | URL, init?: RequestInit) => fetchWithSignals(fetch, input, init, signal)}} : {}),
      cookies: {
        getAll() {
          return another ? [] : cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          if (another) return;
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component where writes are ignored;
            // middleware refreshes the session instead.
          }
        },
      },
    }
  );
}

import {createAdminClient} from "@/lib/supabase/admin";
import {ensureInitialProfile} from "@/lib/auth/initial-profile";
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

export async function GET(request: NextRequest) {
  const url = request.nextUrl.clone();
  const code = url.searchParams.get("code");
  if (code) {
    const cookieStore: { name: string; value: string; options?: object }[] = [];
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            for (const cookie of cookiesToSet) {
              cookieStore.push(cookie);
            }
          },
        },
      }
    );
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`/welcome?error=${encodeURIComponent("Sign-in failed. Try again.")}`, request.url)
      );
    }
    let destination='/';
    let verifiedId: string | undefined;
    try {
      const {data:{user},error:identityError}=await supabase.auth.getUser();
      if(identityError||!user)throw new Error('Session could not be verified');
      verifiedId=user.id;
      const profile=await ensureInitialProfile(createAdminClient(),user.id);
      if(profile.created)destination='/first-meal';
    }catch{
      // Once identity is verified, retain the exchanged session and recover the
      // missing profile instead of sending the person through sign-in again.
      destination=verifiedId
        ? '/choose-handle?error='+encodeURIComponent('Your account could not be prepared. Try again.')
        : '/welcome?error='+encodeURIComponent('Your account could not be prepared. Try signing in again.');
    }
    const response = NextResponse.redirect(new URL(destination, request.url));
    for (const { name, value, options } of cookieStore) {
      response.cookies.set(name, value, options);
    }
    return response;
  }
  const message = url.searchParams.get("error") === "access_denied"
    ? "Sign-in was cancelled."
    : "Sign-in failed. Try again.";
  return NextResponse.redirect(new URL(`/welcome?error=${encodeURIComponent(message)}`, request.url));
}

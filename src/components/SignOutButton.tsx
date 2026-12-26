"use client";
import {useTranslations} from "next-intl";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/lib/auth/actions";
import { detachCurrentPushDevice, withPushLock } from "@/lib/push/lifecycle";
import { blockMediaSession, connectMediaSession } from "@/lib/posts/media-session";
import { clearFeedCache } from "@/lib/posts/feed-cache";
import { leaveSession } from "@/lib/push/leave";
import { takeTypedEmail } from "@/lib/auth/typed-email";
import { forgetPasswordSaved } from "@/lib/auth/password-saved";

/** `entry`: under Choose a handle, for someone who joined with the wrong account. */
export function SignOutButton({desktopButton=false,entry=false}:{desktopButton?:boolean;entry?:boolean}={}) {
  const t=useTranslations("profile");
  useEffect(connectMediaSession, []);
  const leaving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const leave = async () => {
    if (leaving.current) return;
    leaving.current = true;
    setBusy(true); setError(false);
    // A redirect from signOut leaves the page; reaching the next line means the sign-out itself failed.
    try {
      const mediaPrivacy = blockMediaSession();
      clearFeedCache(); takeTypedEmail(); forgetPasswordSaved();
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        // Bound the acknowledgement so a stopped worker cannot block sign-out.
        // Waiting closes the old-cache window before another account signs in.
        await new Promise<void>(resolve => {
          const channel = new MessageChannel();
          const done = () => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); resolve(); };
          const timer = setTimeout(done, 1500);
          channel.port1.onmessage = done;
          try { navigator.serviceWorker.controller!.postMessage({ type: "clear-media", ...mediaPrivacy }, [channel.port2]); }
          catch { done(); }
        });
      }
      await leaveSession({ detach: () => withPushLock(detachCurrentPushDevice), signOut: () => signOut(entry) });
      setError(true);
    } finally {
      leaving.current = false;
      setBusy(false);
    }
  };
  return <div className={entry?"text-center":"text-right"}>
    <button type="button" disabled={busy} onClick={() => { void leave(); }} className={entry?"min-h-tap px-2 text-[14px] font-bold text-text underline underline-offset-[3px]":desktopButton?"h-9 rounded-[10px] bg-field px-[14px] text-[14px] font-semibold":"min-h-tap shrink-0 whitespace-nowrap text-comment text-muted"}>{busy ? t("signingOut") : t("signOut")}</button>
    {error ? <p role="alert" className="text-meta text-muted">{t("signOutFailed")}</p> : null}
  </div>;
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";

import { getApi } from "./api";
import { supabase, supabaseConfigError } from "./auth-client";

export interface AuthUser {
  /** Supabase auth user id, which is also the public.users id. */
  id: string;
  /** App user id; same UUID, kept for existing pages. */
  userId: string;
  name: string;
  username?: string | null;
  email: string;
  image?: string | null;
  emailVerified?: boolean;
}

interface ProfileRow {
  name: string;
  username: string | null;
  email: string;
  image: string | null;
  emailVerified: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoaded: boolean;
  isSignedIn: boolean;
  refetch: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function metadataName(session: Session): string {
  const metadata = session.user.user_metadata ?? {};
  const name =
    (typeof metadata.name === "string" && metadata.name) ||
    (typeof metadata.full_name === "string" && metadata.full_name) ||
    session.user.email?.split("@")[0];
  return name || "Ledg User";
}

function metadataImage(session: Session): string | null {
  const metadata = session.user.user_metadata ?? {};
  const image =
    (typeof metadata.avatar_url === "string" && metadata.avatar_url) ||
    (typeof metadata.picture === "string" && metadata.picture);
  return image || null;
}

function SupabaseConfigErrorScreen() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-extrabold tracking-tight">
        Supabase is not configured
      </h1>
      <p className="text-sm font-medium text-muted-foreground">{supabaseConfigError}</p>
      <p className="text-xs text-muted-foreground">
        Copy the publishable/anon key from Supabase → Project Settings → API Keys, add it
        to <code>client/.env.local</code>, and restart Vite.
      </p>
    </div>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (supabaseConfigError) {
    return <SupabaseConfigErrorScreen />;
  }
  return <AuthProviderInner>{children}</AuthProviderInner>;
}

function AuthProviderInner({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const mounted = useRef(true);

  const loadProfile = useCallback(async (nextSession: Session | null) => {
    if (!nextSession) {
      if (mounted.current) setProfile(null);
      return;
    }

    try {
      const data = await getApi().me.getProfile();
      if (mounted.current) {
        setProfile({
          name: data.name,
          username: data.username,
          email: data.email,
          image: data.image,
          emailVerified: data.emailVerified,
        });
      }
    } catch {
      // The token is valid but the profile request failed (offline, cold
      // start, or a transient API error). Fall back to token claims so the UI
      // can still render; the next refetch repairs it.
      if (mounted.current) {
        setProfile({
          name: metadataName(nextSession),
          username: null,
          email: nextSession.user.email ?? "",
          image: metadataImage(nextSession),
          emailVerified: Boolean(nextSession.user.email_confirmed_at),
        });
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;

    void supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (!mounted.current) return;
        if (error) {
          // eslint-disable-next-line no-console
          console.error("[auth] Failed to read the Supabase session:", error.message);
        }
        setSession(data.session);
        await loadProfile(data.session);
        if (mounted.current) setIsLoaded(true);
      })
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.error("[auth] Failed to initialize the Supabase session:", error);
        if (mounted.current) setIsLoaded(true);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted.current) return;
      setSession(nextSession);
      // Do not await Supabase calls inside this callback; defer the profile
      // request until the auth lock is released.
      setTimeout(() => {
        void loadProfile(nextSession);
      }, 0);
    });

    return () => {
      mounted.current = false;
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  const user: AuthUser | null = session
    ? {
        id: session.user.id,
        userId: session.user.id,
        name: profile?.name ?? metadataName(session),
        username: profile?.username ?? null,
        email: profile?.email ?? session.user.email ?? "",
        image: profile?.image ?? metadataImage(session),
        emailVerified: profile?.emailVerified ?? Boolean(session.user.email_confirmed_at),
      }
    : null;

  const value: AuthContextValue = {
    user,
    isLoaded,
    isSignedIn: Boolean(session),
    refetch: async () => {
      const { data } = await supabase.auth.getSession();
      setSession(data.session);
      await loadProfile(data.session);
    },
    signOut: async () => {
      await supabase.auth.signOut();
      setProfile(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}

-- Supabase reports email/password accounts as provider "email". Earlier
-- migrations translated that to better-auth's "credential" label; the app now
-- uses Supabase's value directly.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (
    id,
    email,
    name,
    image,
    email_verified,
    provider
  )
  VALUES (
    new.id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data->>'avatar_url',
    new.email_confirmed_at IS NOT NULL,
    new.raw_app_meta_data->>'provider'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.handle_user_updated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.users
  SET
    email = COALESCE(new.email, public.users.email),
    name = COALESCE(new.raw_user_meta_data->>'name', public.users.name),
    image = COALESCE(new.raw_user_meta_data->>'avatar_url', public.users.image),
    email_verified = (new.email_confirmed_at IS NOT NULL),
    provider = COALESCE(new.raw_app_meta_data->>'provider', public.users.provider),
    updated_at = now()
  WHERE id = new.id;
  RETURN new;
END;
$$;
--> statement-breakpoint

UPDATE public.users SET provider = 'email' WHERE provider = 'credential';

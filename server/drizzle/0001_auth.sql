-- Supabase auth wiring.
--
-- Every block checks for the auth schema first, so this migration is safe on a
-- plain Postgres used for local repository tests. On Supabase it adds the
-- public.users -> auth.users foreign key, the profile sync triggers, and the
-- TTL jobs that replace Mongo's TTL indexes.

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
    CASE
      WHEN new.raw_app_meta_data->>'provider' = 'email' THEN 'credential'
      ELSE new.raw_app_meta_data->>'provider'
    END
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
    provider = COALESCE(
      CASE
        WHEN new.raw_app_meta_data->>'provider' = 'email' THEN 'credential'
        ELSE new.raw_app_meta_data->>'provider'
      END,
      public.users.provider
    ),
    updated_at = now()
  WHERE id = new.id;
  RETURN new;
END;
$$;
--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'users_id_fkey'
        AND conrelid = 'public.users'::regclass
    ) THEN
      ALTER TABLE public.users
        ADD CONSTRAINT users_id_fkey
        FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgname = 'on_auth_user_created'
        AND tgrelid = 'auth.users'::regclass
    ) THEN
      EXECUTE 'CREATE TRIGGER on_auth_user_created
        AFTER INSERT ON auth.users
        FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgname = 'on_auth_user_updated'
        AND tgrelid = 'auth.users'::regclass
    ) THEN
      EXECUTE 'CREATE TRIGGER on_auth_user_updated
        AFTER UPDATE OF email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at
        ON auth.users
        FOR EACH ROW EXECUTE FUNCTION public.handle_user_updated()';
    END IF;
  END IF;
END;
$$;
--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ledg-purge-notifications') THEN
      PERFORM cron.schedule(
        'ledg-purge-notifications',
        '0 3 * * *',
        $cron$DELETE FROM public.notifications WHERE created_at < now() - interval '90 days'$cron$
      );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ledg-purge-idempotency-keys') THEN
      PERFORM cron.schedule(
        'ledg-purge-idempotency-keys',
        '*/15 * * * *',
        $cron$DELETE FROM public.idempotency_keys WHERE created_at < now() - interval '24 hours'$cron$
      );
    END IF;
  END IF;
END;
$$;

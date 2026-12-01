-- 2026-12-01 Dai chat guard (project xcpznnkpjgyrpbvpnvit).
-- The four in-app Dai chat functions run as postgres (SECURITY DEFINER) and
-- trusted the p_user_id / p_conversation_id they were given, and anon could
-- call them. So anyone with the public app key could read or write any
-- retailer's chats. This adds an owner check to each (service_role is still
-- allowed) and removes EXECUTE from PUBLIC and anon. Bodies are otherwise the
-- live definitions, unchanged.
BEGIN;

-- Preflight: abort if any function differs from the snapshot taken 2026-12-01.
DO $pre$
DECLARE r record; live text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_ai_conversation_history(uuid,text,integer)', 'a1e5248dbf8dc0f1c261e1cc6ec9ed26'),
    ('public.get_or_create_ai_conversation(uuid,text,text)', '20a6cc9a25d188d6e905ec8c0a96c6ce'),
    ('public.get_user_ai_conversations(uuid,integer)', '28762ec294e2df8ce8399040b7383a5c'),
    ('public.save_ai_message(uuid,text,text,jsonb,jsonb)', 'b496d563b309ef8a8a042117e5205c1c')
  ) v(sig, md5) LOOP
    SELECT md5(replace(pg_get_functiondef(r.sig::regprocedure), chr(13), '')) INTO live;
    IF live IS DISTINCT FROM r.md5 THEN
      RAISE EXCEPTION 'preflight: % changed since the snapshot (or this hotfix is already applied)', r.sig;
    END IF;
  END LOOP;
END
$pre$;

-- public.get_ai_conversation_history(uuid,text,integer)
CREATE OR REPLACE FUNCTION public.get_ai_conversation_history(p_user_id uuid, p_thread_id text, p_limit integer DEFAULT 50)
 RETURNS TABLE(message_id uuid, role text, content text, function_calls jsonb, metadata jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- hotfix 20261201: callers may only read or write their own Dai chats.
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Not allowed to act on another user''s data'
      USING ERRCODE = '42501';
  END IF;
    RETURN QUERY
    SELECT 
        m.id,
        m.role,
        m.content,
        m.function_calls,
        m.metadata,
        m.created_at
    FROM public.ai_messages m
    JOIN public.ai_conversations c ON m.conversation_id = c.id
    WHERE c.user_id = p_user_id AND c.thread_id = p_thread_id
    ORDER BY m.created_at ASC
    LIMIT p_limit;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_ai_conversation_history(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ai_conversation_history(uuid,text,integer) TO authenticated, service_role;

-- public.get_or_create_ai_conversation(uuid,text,text)
CREATE OR REPLACE FUNCTION public.get_or_create_ai_conversation(p_user_id uuid, p_thread_id text, p_title text DEFAULT 'New Conversation'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    conversation_id UUID;
BEGIN
  -- hotfix 20261201: callers may only read or write their own Dai chats.
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Not allowed to act on another user''s data'
      USING ERRCODE = '42501';
  END IF;
    -- Try to find existing conversation
    SELECT id INTO conversation_id
    FROM public.ai_conversations
    WHERE user_id = p_user_id AND thread_id = p_thread_id;
    
    -- If not found, create new conversation
    IF conversation_id IS NULL THEN
        INSERT INTO public.ai_conversations (user_id, thread_id, title)
        VALUES (p_user_id, p_thread_id, p_title)
        RETURNING id INTO conversation_id;
    END IF;
    
    RETURN conversation_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_or_create_ai_conversation(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_ai_conversation(uuid,text,text) TO authenticated, service_role;

-- public.get_user_ai_conversations(uuid,integer)
CREATE OR REPLACE FUNCTION public.get_user_ai_conversations(p_user_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(conversation_id uuid, thread_id text, title text, status text, last_message text, message_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- hotfix 20261201: callers may only read or write their own Dai chats.
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND (auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Not allowed to act on another user''s data'
      USING ERRCODE = '42501';
  END IF;
    RETURN QUERY
    SELECT 
        c.id,
        c.thread_id,
        c.title,
        c.status,
        (
            SELECT m.content 
            FROM public.ai_messages m 
            WHERE m.conversation_id = c.id 
            ORDER BY m.created_at DESC 
            LIMIT 1
        ) as last_message,
        (
            SELECT COUNT(*) 
            FROM public.ai_messages m 
            WHERE m.conversation_id = c.id
        ) as message_count,
        c.created_at,
        c.updated_at
    FROM public.ai_conversations c
    WHERE c.user_id = p_user_id AND c.status = 'active'
    ORDER BY c.updated_at DESC
    LIMIT p_limit;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_user_ai_conversations(uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_ai_conversations(uuid,integer) TO authenticated, service_role;

-- public.save_ai_message(uuid,text,text,jsonb,jsonb)
CREATE OR REPLACE FUNCTION public.save_ai_message(p_conversation_id uuid, p_role text, p_content text, p_function_calls jsonb DEFAULT '[]'::jsonb, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    message_id UUID;
BEGIN
  -- hotfix 20261201: callers may only write to their own Dai chats.
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND (auth.uid() IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.ai_conversations c
       WHERE c.id = p_conversation_id AND c.user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Not allowed to act on another user''s data'
      USING ERRCODE = '42501';
  END IF;
    INSERT INTO public.ai_messages (
        conversation_id,
        role,
        content,
        function_calls,
        metadata
    )
    VALUES (
        p_conversation_id,
        p_role,
        p_content,
        p_function_calls,
        p_metadata
    )
    RETURNING id INTO message_id;
    
    -- Update conversation timestamp
    UPDATE public.ai_conversations
    SET updated_at = NOW()
    WHERE id = p_conversation_id;
    
    RETURN message_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_ai_message(uuid,text,text,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_ai_message(uuid,text,text,jsonb,jsonb) TO authenticated, service_role;

-- Self-test. Runs as a real app user (Kiro Test Store), then as anon. It ends
-- with a marker error that rolls back its own test rows, so nothing it writes
-- is kept. Any failed check aborts the whole script.
DO $selftest$
DECLARE
  me uuid := 'f1d47020-49b7-4028-a974-2bbb747c0f7c';
  other uuid;
  other_conv uuid;
  conv uuid;
  tid text := 'selftest-' || gen_random_uuid();
  n int;
BEGIN
  BEGIN
    SELECT id INTO other FROM public.profiles WHERE id <> me LIMIT 1;
    SELECT id INTO other_conv FROM public.ai_conversations WHERE user_id <> me LIMIT 1;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);

    -- Own chat: create, save, read back, list.
    conv := public.get_or_create_ai_conversation(me, tid, 'self-test');
    PERFORM public.save_ai_message(conv, 'user', 'self-test');
    SELECT count(*) INTO n FROM public.get_ai_conversation_history(me, tid, 10);
    IF n <> 1 THEN RAISE EXCEPTION 'selftest: own history returned % rows, expected 1', n; END IF;
    SELECT count(*) INTO n FROM public.get_user_ai_conversations(me, 50) WHERE thread_id = tid;
    IF n <> 1 THEN RAISE EXCEPTION 'selftest: own chat list missing the test chat'; END IF;

    -- Another user's data: every call must be refused.
    BEGIN PERFORM public.get_or_create_ai_conversation(other, tid || '-x', 't');
      RAISE EXCEPTION 'selftest: created a chat for another user';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM * FROM public.get_ai_conversation_history(other, 'any', 1);
      RAISE EXCEPTION 'selftest: read another user''s history';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM * FROM public.get_user_ai_conversations(other, 1);
      RAISE EXCEPTION 'selftest: listed another user''s chats';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF other_conv IS NOT NULL THEN
      BEGIN PERFORM public.save_ai_message(other_conv, 'user', 'x');
        RAISE EXCEPTION 'selftest: wrote into another user''s chat';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;

    -- Logged out (anon): no EXECUTE at all.
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    PERFORM set_config('role', 'anon', true);
    BEGIN PERFORM * FROM public.get_user_ai_conversations(me, 1);
      RAISE EXCEPTION 'selftest: anon could list chats';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'self-test passed';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    RAISE NOTICE 'self-test passed; its test rows were rolled back';
  END;
END
$selftest$;

-- Postcheck: all four have the owner check and anon/PUBLIC cannot execute.
DO $post$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig, pg_get_functiondef(p.oid) AS d
           FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
           WHERE ns.nspname = 'public' AND p.proname IN
             ('get_or_create_ai_conversation','save_ai_message','get_ai_conversation_history','get_user_ai_conversations') LOOP
    IF position('hotfix 20261201' in r.d) = 0 THEN RAISE EXCEPTION 'postcheck: % has no owner check', r.sig; END IF;
    IF has_function_privilege('anon', r.sig, 'execute') THEN RAISE EXCEPTION 'postcheck: anon can still run %', r.sig; END IF;
    IF NOT has_function_privilege('authenticated', r.sig, 'execute') THEN RAISE EXCEPTION 'postcheck: app users lost %', r.sig; END IF;
  END LOOP;
END
$post$;

COMMIT;

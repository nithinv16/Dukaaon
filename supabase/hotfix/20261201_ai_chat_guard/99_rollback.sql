-- Rollback for 20261201_ai_chat_guard: restores the 2026-12-01 live definitions
-- (no owner check) and the old EXECUTE grants, including anon.
BEGIN;

-- public.get_ai_conversation_history(uuid,text,integer)
CREATE OR REPLACE FUNCTION public.get_ai_conversation_history(p_user_id uuid, p_thread_id text, p_limit integer DEFAULT 50)
 RETURNS TABLE(message_id uuid, role text, content text, function_calls jsonb, metadata jsonb, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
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
GRANT EXECUTE ON FUNCTION public.get_ai_conversation_history(uuid,text,integer) TO PUBLIC, anon, authenticated, service_role;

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
GRANT EXECUTE ON FUNCTION public.get_or_create_ai_conversation(uuid,text,text) TO PUBLIC, anon, authenticated, service_role;

-- public.get_user_ai_conversations(uuid,integer)
CREATE OR REPLACE FUNCTION public.get_user_ai_conversations(p_user_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(conversation_id uuid, thread_id text, title text, status text, last_message text, message_count bigint, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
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
GRANT EXECUTE ON FUNCTION public.get_user_ai_conversations(uuid,integer) TO PUBLIC, anon, authenticated, service_role;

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
GRANT EXECUTE ON FUNCTION public.save_ai_message(uuid,text,text,jsonb,jsonb) TO PUBLIC, anon, authenticated, service_role;

COMMIT;

-- =============================================================================
-- Exact rollback of 01_lockdown.sql, generated from the same 2026-10-31 snapshot.
-- Restores the previous (insecure) state. Use only if wave 1 breaks a flow.
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "hotfix_profiles_insert_own" ON public.profiles;
DROP POLICY IF EXISTS "hotfix_profiles_update_own" ON public.profiles;
DROP POLICY IF EXISTS "hotfix_seller_details_insert_own" ON public.seller_details;
DROP POLICY IF EXISTS "hotfix_seller_details_update_own" ON public.seller_details;
DROP POLICY IF EXISTS "hotfix_products_insert_own" ON public.products;
DROP POLICY IF EXISTS "hotfix_products_update_own" ON public.products;
DROP POLICY IF EXISTS "hotfix_orders_insert_participant" ON public.orders;
DROP POLICY IF EXISTS "hotfix_orders_update_participant" ON public.orders;
DROP POLICY IF EXISTS "hotfix_master_orders_insert_own" ON public.master_orders;
DROP POLICY IF EXISTS "hotfix_master_orders_update_participant" ON public.master_orders;
DROP POLICY IF EXISTS "hotfix_enquiry_select_own" ON public.enquiry_messages;
DROP POLICY IF EXISTS "hotfix_enquiry_update_own" ON public.enquiry_messages;
DROP POLICY IF EXISTS "hotfix_seller_notifications_insert" ON public.seller_notifications;
DROP POLICY IF EXISTS "hotfix_seller_notifications_own" ON public.seller_notifications;
DROP POLICY IF EXISTS "hotfix_user_behavior_logs_own" ON public.user_behavior_logs;
DROP POLICY IF EXISTS "hotfix_user_preferences_own" ON public.user_preferences;

CREATE POLICY "Anon can read profiles for auth" ON public.profiles AS PERMISSIVE FOR SELECT TO anon
  USING (true);
CREATE POLICY "Authenticated users can insert profiles" ON public.profiles AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Authenticated users can update profiles" ON public.profiles AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Anon can read seller details" ON public.seller_details AS PERMISSIVE FOR SELECT TO anon
  USING (true);
CREATE POLICY "Authenticated users can insert seller details" ON public.seller_details AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Authenticated users can update seller details" ON public.seller_details AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Authenticated users can insert products" ON public.products AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Authenticated users can update products" ON public.products AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Authenticated users can insert orders" ON public.orders AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Authenticated users can update orders" ON public.orders AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Authenticated users can insert master orders" ON public.master_orders AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Authenticated users can update master orders" ON public.master_orders AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Enable read for authenticated users" ON public.enquiry_messages AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);
CREATE POLICY "Enable update for authenticated users" ON public.enquiry_messages AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);

ALTER TABLE public.seller_notifications DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_behavior_logs DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiry_messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_partners_backup DISABLE ROW LEVEL SECURITY;
GRANT ALL ON public.seller_notifications TO anon;
GRANT ALL ON public.user_behavior_logs TO anon;
GRANT ALL ON public.user_preferences TO anon;
GRANT ALL ON public.delivery_partners_backup TO anon;
ALTER VIEW public.user_profiles RESET (security_invoker);
GRANT SELECT, TRUNCATE, REFERENCES, TRIGGER ON public.user_profiles TO anon;
ALTER VIEW public.customer_order_tracking RESET (security_invoker);
GRANT ALL ON public.customer_order_tracking TO anon;
ALTER VIEW public.delivery_partner_batches RESET (security_invoker);
GRANT ALL ON public.delivery_partner_batches TO anon;
ALTER VIEW public.cart_summary RESET (security_invoker);
GRANT ALL ON public.cart_summary TO anon;
ALTER VIEW public.ai_orders_view RESET (security_invoker);
GRANT ALL ON public.ai_orders_view TO anon;
ALTER VIEW public.manual_orders_view RESET (security_invoker);
GRANT ALL ON public.manual_orders_view TO anon;
ALTER VIEW public.ai_feedback_analytics RESET (security_invoker);
GRANT ALL ON public.ai_feedback_analytics TO anon;

-- Original function bodies, verbatim.
-- update_profile_business_details(uuid,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.update_profile_business_details(p_user_id uuid, p_shop_name text, p_owner_name text, p_address text, p_pincode text, p_gst_number text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  updated_user_id UUID;
  current_details JSONB;
  updated_details JSONB;
  result JSONB;
BEGIN
  -- First, get current business_details if available
  SELECT id, business_details INTO updated_user_id, current_details
  FROM profiles
  WHERE id = p_user_id;

  IF updated_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User not found'
    );
  END IF;

  -- Handle null business_details by creating an empty object
  IF current_details IS NULL THEN
    current_details := '{}'::jsonb;
  END IF;

  -- Create updated business_details JSON
  updated_details := jsonb_build_object(
    'shopName', p_shop_name,
    'ownerName', p_owner_name,
    'address', p_address,
    'pincode', p_pincode,
    'created_at', CURRENT_TIMESTAMP
  );

  -- Add GST number if provided
  IF p_gst_number IS NOT NULL THEN
    updated_details := updated_details || jsonb_build_object('gstNumber', p_gst_number);
  ELSE
    updated_details := updated_details || jsonb_build_object('gstNumber', null);
  END IF;

  -- Update the user profile. `profiles` is the ONLY table this function
  -- writes: it is the retailer store of record. The seller_details
  -- UPDATE + INSERT that used to sit here have been removed - they were
  -- creating seller rows for retailers, and seller KYC data is owned by
  -- the seller KYC flow, never by this function.
  UPDATE profiles
  SET
    business_details = updated_details,
    status = 'active',
    updated_at = CURRENT_TIMESTAMP
  WHERE id = p_user_id
  RETURNING business_details INTO result;

  -- Return success result (shape unchanged for existing callers)
  RETURN jsonb_build_object(
    'success', true,
    'business_details', result
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', SQLERRM,
      'details', 'SQL error occurred while updating business_details'
    );
END;
$function$;

-- update_kyc_document(uuid,text,text)
CREATE OR REPLACE FUNCTION public.update_kyc_document(p_user_id uuid, p_document_type text, p_document_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    -- Validate document type
    IF p_document_type NOT IN ('id_proof', 'address_proof', 'business_proof') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Invalid document type. Must be id_proof, address_proof, or business_proof'
        );
    END IF;

    -- Update the specific document URL column
    IF p_document_type = 'id_proof' THEN
        UPDATE public.profiles 
        SET id_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    ELSIF p_document_type = 'address_proof' THEN
        UPDATE public.profiles 
        SET address_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    ELSIF p_document_type = 'business_proof' THEN
        UPDATE public.profiles 
        SET business_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    END IF;

    -- Check if update was successful
    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Document URL updated successfully'
        );
    ELSE
        RETURN jsonb_build_object(
            'success', false,
            'error', 'User not found or update failed'
        );
    END IF;

EXCEPTION
    WHEN OTHERS THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', SQLERRM
        );
END;
$function$;

-- update_profile_image_url(uuid,text)
CREATE OR REPLACE FUNCTION public.update_profile_image_url(p_user_id uuid, p_image_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  updated_profile_id UUID;
  profile_exists BOOLEAN;
  current_url TEXT;
BEGIN
  -- Log the input parameters
  RAISE NOTICE 'update_profile_image_url called with user_id: %, image_url: %', p_user_id, p_image_url;
  
  -- Check if profile exists first
  SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id = p_user_id) INTO profile_exists;
  
  IF NOT profile_exists THEN
    RAISE NOTICE 'Profile not found for user_id: %', p_user_id;
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Profile not found for user ID: ' || p_user_id::text
    );
  END IF;
  
  -- Get current profile_image_url for logging
  SELECT profile_image_url INTO current_url FROM public.profiles WHERE id = p_user_id;
  RAISE NOTICE 'Current profile_image_url: %, New URL: %', current_url, p_image_url;
  
  -- Update the profile_image_url
  UPDATE public.profiles
  SET
    profile_image_url = p_image_url,
    updated_at = now()
  WHERE id = p_user_id
  RETURNING id INTO updated_profile_id;
  
  -- Log the update result
  RAISE NOTICE 'Update completed. Updated profile ID: %', updated_profile_id;
  
  -- Return the result
  IF updated_profile_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Profile not found or not updated'
    );
  ELSE
    RETURN jsonb_build_object(
      'success', true,
      'id', updated_profile_id,
      'message', 'Profile image URL updated successfully',
      'previous_url', current_url,
      'new_url', p_image_url
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Error in update_profile_image_url: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object(
      'success', false,
      'error', SQLERRM,
      'code', SQLSTATE
    );
END;
$function$;

-- update_user_location(uuid,double precision,double precision)
CREATE OR REPLACE FUNCTION public.update_user_location(p_user_id uuid, p_latitude double precision, p_longitude double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  result JSONB;
BEGIN
  -- Update the user profile with location coordinates
  UPDATE profiles
  SET 
    latitude = p_latitude,
    longitude = p_longitude,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = p_user_id
  RETURNING jsonb_build_object('latitude', latitude, 'longitude', longitude) INTO result;
  
  -- Return success result
  RETURN jsonb_build_object(
    'success', TRUE,
    'location', result
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', FALSE,
      'error', SQLERRM,
      'details', 'SQL error occurred while updating location'
    );
END;
$function$;

-- get_ai_user_profile(uuid)
CREATE OR REPLACE FUNCTION public.get_ai_user_profile(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    profile_data JSONB;
BEGIN
    SELECT jsonb_build_object(
        'id', p.id,
        'phone_number', p.phone_number,
        'role', p.role,
        'status', p.status,
        'business_details', p.business_details,
        'location', jsonb_build_object(
            'latitude', p.latitude,
            'longitude', p.longitude,
            'address', p.location_address
        ),
        'language', p.language,
        'shop_image_url', p.shop_image_url,
        'kyc_document_urls', p.kyc_document_urls,
        'created_at', p.created_at,
        'updated_at', p.updated_at,
        'seller_details', CASE 
            WHEN p.role = 'seller' THEN jsonb_build_object(
                'shop_name', p.business_details->>'shopName',
                'shop_address', p.business_details->>'address',
                'shop_type', p.business_details->>'shopType',
                'gst_number', p.business_details->>'gstNumber',
                'pan_number', p.business_details->>'panNumber'
            )
            ELSE NULL
        END,
        'retailer_details', CASE 
            WHEN p.role = 'retailer' THEN jsonb_build_object(
                'shop_name', p.business_details->>'shopName',
                'shop_address', p.business_details->>'address',
                'preferred_categories', p.business_details->>'preferredCategories'
            )
            ELSE NULL
        END
    ) INTO profile_data
    FROM public.profiles p
    WHERE p.id = p_user_id;
    
    RETURN COALESCE(profile_data, '{}'::jsonb);
END;
$function$;

-- get_ai_conversation_history(uuid,text,integer)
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

-- get_user_ai_conversations(uuid,integer)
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

-- get_or_create_ai_conversation(uuid,text,text)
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

-- save_ai_feedback(text,text,uuid,text,text,text,text,text,jsonb,integer,integer,jsonb)
CREATE OR REPLACE FUNCTION public.save_ai_feedback(p_message_id text, p_conversation_id text, p_user_id uuid, p_rating text, p_feedback_text text DEFAULT NULL::text, p_feedback_category text DEFAULT NULL::text, p_response_content text DEFAULT ''::text, p_user_query text DEFAULT NULL::text, p_function_calls jsonb DEFAULT '[]'::jsonb, p_search_results_count integer DEFAULT 0, p_order_items_count integer DEFAULT 0, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_feedback_id UUID;
BEGIN
    INSERT INTO public.ai_feedback (
        message_id,
        conversation_id,
        user_id,
        rating,
        feedback_text,
        feedback_category,
        response_content,
        user_query,
        function_calls,
        search_results_count,
        order_items_count,
        metadata
    ) VALUES (
        p_message_id,
        p_conversation_id,
        p_user_id,
        p_rating,
        p_feedback_text,
        p_feedback_category,
        p_response_content,
        p_user_query,
        p_function_calls,
        p_search_results_count,
        p_order_items_count,
        p_metadata
    )
    RETURNING id INTO v_feedback_id;
    
    RETURN v_feedback_id;
END;
$function$;

-- get_user_feedback_summary(uuid)
CREATE OR REPLACE FUNCTION public.get_user_feedback_summary(p_user_id uuid)
 RETURNS TABLE(total_feedback bigint, positive_count bigint, negative_count bigint, positive_rate numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    RETURN QUERY
    SELECT 
        COUNT(*)::BIGINT as total_feedback,
        COUNT(*) FILTER (WHERE rating = 'positive')::BIGINT as positive_count,
        COUNT(*) FILTER (WHERE rating = 'negative')::BIGINT as negative_count,
        CASE 
            WHEN COUNT(*) > 0 THEN 
                ROUND((COUNT(*) FILTER (WHERE rating = 'positive')::NUMERIC / COUNT(*)::NUMERIC) * 100, 2)
            ELSE 0
        END as positive_rate
    FROM public.ai_feedback
    WHERE user_id = p_user_id;
END;
$function$;

-- accept_delivery_batch(uuid,uuid)
CREATE OR REPLACE FUNCTION public.accept_delivery_batch(p_batch_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_master_order_id UUID;
BEGIN
    RAISE NOTICE 'accept_delivery_batch called with batch_id: %, user_id: %', p_batch_id, p_user_id;
    
    -- Validate inputs
    IF p_batch_id IS NULL OR p_user_id IS NULL THEN
        RAISE NOTICE 'Invalid input parameters';
        RETURN FALSE;
    END IF;
    
    -- Update delivery batch with delivery_partner_id (NOT user_id) and set status to accepted
    UPDATE delivery_batches 
    SET 
        status = 'accepted',
        delivery_partner_id = p_user_id,  -- FIXED: Use delivery_partner_id instead of user_id
        accepted_at = NOW(),
        updated_at = NOW()
    WHERE id = p_batch_id AND status = 'pending'
    RETURNING master_order_id INTO v_master_order_id;
    
    -- Check if update was successful
    IF v_master_order_id IS NULL THEN
        RAISE NOTICE 'Failed to update delivery batch: %', p_batch_id;
        RETURN FALSE;
    END IF;
    
    RAISE NOTICE 'Updated delivery batch % to accepted with delivery_partner_id %', p_batch_id, p_user_id;
    
    -- Update master order status to 'accepted'
    UPDATE master_orders 
    SET 
        status = 'accepted',
        updated_at = NOW()
    WHERE id = v_master_order_id;
    
    RAISE NOTICE 'Updated master order % to accepted', v_master_order_id;
    
    -- Update all individual orders in this master order to 'accepted'
    UPDATE orders 
    SET 
        status = 'accepted',
        updated_at = NOW()
    WHERE master_order_id = v_master_order_id;
    
    RAISE NOTICE 'Updated individual orders for master order % to accepted', v_master_order_id;
    
    RETURN TRUE;
END;
$function$;

-- get_frequently_purchased_products(uuid,integer)
CREATE OR REPLACE FUNCTION public.get_frequently_purchased_products(user_id_param uuid, limit_param integer DEFAULT 10)
 RETURNS TABLE(product_id uuid, purchase_count bigint, last_purchased_at timestamp with time zone, total_quantity bigint, average_price numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    ph.product_id,
    COUNT(DISTINCT ph.order_id) as purchase_count,
    MAX(ph.purchased_at) as last_purchased_at,
    SUM(ph.quantity) as total_quantity,
    AVG(ph.price) as average_price
  FROM purchase_history ph
  WHERE ph.retailer_id = user_id_param
  GROUP BY ph.product_id
  ORDER BY purchase_count DESC, last_purchased_at DESC
  LIMIT limit_param;
END;
$function$;

-- get_purchase_statistics(uuid)
CREATE OR REPLACE FUNCTION public.get_purchase_statistics(user_id_param uuid)
 RETURNS TABLE(total_orders bigint, total_products bigint, total_spent numeric, favorite_category text, favorite_brand text)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(DISTINCT ph.order_id),
    COUNT(DISTINCT ph.product_id),
    SUM(ph.price * ph.quantity),
    (
      SELECT p.category
      FROM purchase_history ph2
      JOIN products p ON ph2.product_id = p.id
      WHERE ph2.retailer_id = user_id_param
      GROUP BY p.category
      ORDER BY COUNT(*) DESC
      LIMIT 1
    ),
    (
      SELECT p.brand
      FROM purchase_history ph3
      JOIN products p ON ph3.product_id = p.id
      WHERE ph3.retailer_id = user_id_param
        AND p.brand IS NOT NULL
      GROUP BY p.brand
      ORDER BY COUNT(*) DESC
      LIMIT 1
    )
  FROM purchase_history ph
  WHERE ph.retailer_id = user_id_param;
END;
$function$;

-- generate_simple_recommendations(uuid)
CREATE OR REPLACE FUNCTION public.generate_simple_recommendations(user_id_param uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  rec RECORD;
BEGIN
  -- Clear old recommendations
  DELETE FROM product_recommendations WHERE retailer_id = user_id_param;
  
  -- Add frequently purchased products
  FOR rec IN
    SELECT product_id, purchase_count
    FROM get_frequently_purchased_products(user_id_param, 20)
  LOOP
    INSERT INTO product_recommendations (retailer_id, product_id, score, reason)
    VALUES (
      user_id_param,
      rec.product_id,
      rec.purchase_count::FLOAT * 10.0,
      'frequently_purchased'
    )
    ON CONFLICT (retailer_id, product_id) DO UPDATE
    SET score = EXCLUDED.score, reason = EXCLUDED.reason, updated_at = NOW();
  END LOOP;
  
  -- Add similar products from same categories
  INSERT INTO product_recommendations (retailer_id, product_id, score, reason)
  SELECT DISTINCT
    user_id_param,
    p2.id,
    5.0,
    'similar_category'
  FROM purchase_history ph
  JOIN products p1 ON ph.product_id = p1.id
  JOIN products p2 ON p1.category = p2.category
  WHERE ph.retailer_id = user_id_param
    AND p2.id NOT IN (
      SELECT product_id FROM purchase_history WHERE retailer_id = user_id_param
    )
    AND p2.is_active = true
  LIMIT 20
  ON CONFLICT (retailer_id, product_id) DO NOTHING;
END;
$function$;

-- get_referral_stats(uuid)
CREATE OR REPLACE FUNCTION public.get_referral_stats(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    stats JSONB;
    user_code TEXT;
    referrer_reward JSONB;
BEGIN
    -- Get user's referral code (generate if doesn't exist)
    SELECT referral_code INTO user_code FROM public.profiles WHERE id = p_user_id;
    
    IF user_code IS NULL THEN
        user_code := public.generate_referral_code(p_user_id);
    END IF;
    
    -- Get current reward amount
    SELECT value INTO referrer_reward 
    FROM public.referral_settings 
    WHERE key = 'referrer_reward' AND is_active = true;
    
    -- Build stats
    SELECT jsonb_build_object(
        'referral_code', user_code,
        'reward_per_referral', referrer_reward,
        'total_referrals', COALESCE(p.total_referrals, 0),
        'total_earnings', COALESCE(p.total_referral_earnings, 0),
        'wallet_balance', COALESCE(p.wallet_balance, 0),
        'pending_referrals', (
            SELECT COUNT(*) FROM public.referrals 
            WHERE referrer_id = p_user_id AND status = 'pending'
        ),
        'successful_referrals', (
            SELECT COUNT(*) FROM public.referrals 
            WHERE referrer_id = p_user_id AND status = 'rewarded'
        )
    ) INTO stats
    FROM public.profiles p
    WHERE p.id = p_user_id;
    
    RETURN stats;
END;
$function$;

-- process_referral_on_signup(uuid,text,text)
CREATE OR REPLACE FUNCTION public.process_referral_on_signup(p_new_user_id uuid, p_referral_code text DEFAULT NULL::text, p_device_fingerprint text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    referrer_id UUID;
    referral_code_record RECORD;
    found_click RECORD;
    new_referral_id UUID;
    referrer_reward JSONB;
    referee_reward JSONB;
    program_status JSONB;
BEGIN
    -- Check if referral program is enabled
    SELECT value INTO program_status 
    FROM public.referral_settings 
    WHERE key = 'program_status' AND is_active = true;
    
    IF NOT (program_status->>'enabled')::BOOLEAN THEN
        RETURN jsonb_build_object('success', false, 'message', 'Referral program is not active');
    END IF;
    
    -- First, try to find referral code if provided
    IF p_referral_code IS NOT NULL THEN
        SELECT rc.*, p.id as owner_id 
        INTO referral_code_record
        FROM public.referral_codes rc
        LEFT JOIN public.profiles p ON rc.user_id = p.id
        WHERE rc.code = p_referral_code 
        AND rc.is_active = true
        AND (rc.expires_at IS NULL OR rc.expires_at > NOW())
        AND (rc.max_uses IS NULL OR rc.current_uses < rc.max_uses);
        
        IF FOUND THEN
            referrer_id := referral_code_record.owner_id;
        END IF;
    END IF;
    
    -- If no code provided, try device fingerprint matching
    IF referrer_id IS NULL AND p_device_fingerprint IS NOT NULL THEN
        SELECT * INTO found_click
        FROM public.referral_link_clicks
        WHERE device_fingerprint = p_device_fingerprint
        AND converted = false
        AND clicked_at > NOW() - INTERVAL '7 days' -- Click must be within last 7 days
        ORDER BY clicked_at DESC
        LIMIT 1;
        
        IF FOUND THEN
            -- Find the referrer from the code used in the click
            SELECT rc.user_id INTO referrer_id
            FROM public.referral_codes rc
            WHERE rc.code = found_click.referral_code;
            
            -- Mark the click as converted
            UPDATE public.referral_link_clicks
            SET converted = true, converted_user_id = p_new_user_id
            WHERE id = found_click.id;
            
            p_referral_code := found_click.referral_code;
        END IF;
    END IF;
    
    -- If we found a referrer, create the referral
    IF referrer_id IS NOT NULL AND referrer_id != p_new_user_id THEN
        -- Get reward amounts from settings
        SELECT value INTO referrer_reward 
        FROM public.referral_settings 
        WHERE key = 'referrer_reward' AND is_active = true;
        
        SELECT value INTO referee_reward 
        FROM public.referral_settings 
        WHERE key = 'referee_reward' AND is_active = true;
        
        -- Create the referral record
        INSERT INTO public.referrals (
            referrer_id,
            referee_id,
            referral_code,
            referral_code_id,
            tracking_method,
            status,
            referrer_reward_amount,
            referee_reward_amount,
            metadata
        ) VALUES (
            referrer_id,
            p_new_user_id,
            COALESCE(p_referral_code, 'DEVICE_MATCH'),
            referral_code_record.id,
            CASE WHEN p_referral_code IS NOT NULL THEN 'code' ELSE 'device_fingerprint' END,
            'pending',
            (referrer_reward->>'amount')::NUMERIC,
            (referee_reward->>'amount')::NUMERIC,
            jsonb_build_object(
                'device_fingerprint', p_device_fingerprint,
                'code_type', referral_code_record.code_type
            )
        )
        RETURNING id INTO new_referral_id;
        
        -- Update profiles
        UPDATE public.profiles
        SET referred_by = referrer_id, 
            referral_source = COALESCE(referral_code_record.code_type, 'unknown')
        WHERE id = p_new_user_id;
        
        -- Update referral code usage count
        IF referral_code_record.id IS NOT NULL THEN
            UPDATE public.referral_codes
            SET current_uses = current_uses + 1,
                updated_at = NOW()
            WHERE id = referral_code_record.id;
        END IF;
        
        -- Update referrer's total referrals count
        UPDATE public.profiles
        SET total_referrals = total_referrals + 1
        WHERE id = referrer_id;
        
        RETURN jsonb_build_object(
            'success', true,
            'referral_id', new_referral_id,
            'referrer_id', referrer_id,
            'referee_reward', referee_reward,
            'message', 'Referral created successfully'
        );
    END IF;
    
    RETURN jsonb_build_object('success', false, 'message', 'No valid referral found');
END;
$function$;

-- save_ai_message(uuid,text,text,jsonb,jsonb)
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

-- Original EXECUTE grants.
GRANT EXECUTE ON FUNCTION public.update_payment_config(text,jsonb) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_pending_online_orders() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_pending_orders() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_profile_unified(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_profile_unified(text,text,jsonb) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_seller_profile(text,jsonb) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_seller_profile(uuid,text,text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_retailer_profile(text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_profile_no_constraint(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_user_profile_direct(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_user_profile(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.fix_profile_creation(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.diagnose_profile_creation(text,text) TO PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_referral_on_first_order(uuid,uuid,numeric) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_stock_delivery_booking(character varying,character varying,text,text,character varying,integer,numeric,numeric,numeric,numeric,character varying,character varying,text,jsonb,numeric) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_batch_otp(uuid,text,boolean) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_batch_status(uuid,text,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_delivery_batch_otp(uuid,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_profile_business_details(uuid,text,text,text,text,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_kyc_document(uuid,text,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_profile_image_url(uuid,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_user_location(uuid,double precision,double precision) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_user_profile(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ai_conversation_history(uuid,text,integer) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_ai_conversations(uuid,integer) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_ai_conversation(uuid,text,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_ai_feedback(text,text,uuid,text,text,text,text,text,jsonb,integer,integer,jsonb) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_feedback_summary(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_delivery_batch(uuid,uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_frequently_purchased_products(uuid,integer) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_purchase_statistics(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_simple_recommendations(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_referral_stats(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_referral_on_signup(uuid,text,text) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_ai_message(uuid,text,text,jsonb,jsonb) TO PUBLIC, anon, authenticated;

COMMIT;
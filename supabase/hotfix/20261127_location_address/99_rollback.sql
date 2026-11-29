-- Rollback: restores production's apply_profile_change_request as read on 2026-11-27 (applied same day), before 01_apply.sql.
begin;
CREATE OR REPLACE FUNCTION public.apply_profile_change_request(request_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    req RECORD;
    changes JSONB;
    profile_changes JSONB;
BEGIN
    SELECT * INTO req FROM public.profile_change_requests WHERE id = request_id AND status = 'approved';
    
    IF req IS NULL THEN
        RETURN FALSE;
    END IF;
    
    changes := req.requested_changes;
    profile_changes := '{}'::jsonb;
    
    IF req.user_role = 'seller' THEN
        UPDATE public.seller_details
        SET 
            business_name = COALESCE(changes->>'business_name', business_name),
            owner_name = COALESCE(changes->>'owner_name', owner_name),
            address = COALESCE(changes->'address', address),
            gst_number = COALESCE(changes->>'gst_number', gst_number)
        WHERE user_id = req.user_id;
        
        IF changes ? 'phone_number' THEN
            profile_changes := profile_changes || jsonb_build_object('phone_number', changes->>'phone_number');
        END IF;
        IF changes ? 'latitude' THEN
            profile_changes := profile_changes || jsonb_build_object('latitude', (changes->>'latitude')::float);
        END IF;
        IF changes ? 'longitude' THEN
            profile_changes := profile_changes || jsonb_build_object('longitude', (changes->>'longitude')::float);
        END IF;
        
    ELSIF req.user_role = 'retailer' THEN
        IF changes ? 'phone_number' THEN
            profile_changes := profile_changes || jsonb_build_object('phone_number', changes->>'phone_number');
        END IF;
        IF changes ? 'latitude' THEN
            profile_changes := profile_changes || jsonb_build_object('latitude', (changes->>'latitude')::float);
        END IF;
        IF changes ? 'longitude' THEN
            profile_changes := profile_changes || jsonb_build_object('longitude', (changes->>'longitude')::float);
        END IF;
        
        IF changes ? 'shopName' OR changes ? 'ownerName' OR changes ? 'address' OR changes ? 'gstNumber' THEN
            UPDATE public.profiles
            SET business_details = business_details || 
                jsonb_strip_nulls(jsonb_build_object(
                    'shopName', changes->>'shopName',
                    'ownerName', changes->>'ownerName',
                    'address', changes->>'address',
                    'gstNumber', changes->>'gstNumber'
                ))
            WHERE id = req.user_id;
        END IF;
    END IF;
    
    IF profile_changes != '{}'::jsonb THEN
        UPDATE public.profiles
        SET 
            phone_number = COALESCE((profile_changes->>'phone_number'), phone_number),
            latitude = COALESCE((profile_changes->>'latitude')::float, latitude),
            longitude = COALESCE((profile_changes->>'longitude')::float, longitude),
            location_updated_at = CASE 
                WHEN profile_changes ? 'latitude' OR profile_changes ? 'longitude' 
                THEN NOW() 
                ELSE location_updated_at 
            END
        WHERE id = req.user_id;
    END IF;
    
    RETURN TRUE;
END;
$function$;
commit;

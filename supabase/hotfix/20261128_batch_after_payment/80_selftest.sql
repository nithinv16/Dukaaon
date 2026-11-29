-- Runs inside the dry-run transaction (after 01 without COMMIT): a fake paid
-- online master order must get exactly one delivery batch; a cash one keeps none.
DO $$
DECLARE
  v_buyer uuid; v_seller uuid; v_m uuid; v_n int;
BEGIN
  SELECT o.user_id, o.seller_id INTO v_buyer, v_seller FROM orders o
   WHERE o.user_id IS NOT NULL AND o.seller_id IS NOT NULL LIMIT 1;
  INSERT INTO master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, status, payment_status, payment_method, delivery_address)
  VALUES ('SELFTEST-BATCH-' || floor(random()*1e9)::text, v_buyer, 100, 20, 120, 'pending', 'pending', 'online', '{"street":"selftest"}')
  RETURNING id INTO v_m;
  INSERT INTO orders (user_id, seller_id, master_order_id, items, total_amount, delivery_fee, status, payment_status, payment_method)
  VALUES (v_buyer, v_seller, v_m, '[{"name":"x","quantity":1,"price":"100"}]', 100, 20, 'placed', 'pending', 'online');
  SELECT count(*) INTO v_n FROM delivery_batches WHERE master_order_id = v_m;
  IF v_n <> 0 THEN RAISE EXCEPTION 'selftest: batch exists before payment (%)', v_n; END IF;
  UPDATE master_orders SET payment_status = 'paid' WHERE id = v_m;
  SELECT count(*) INTO v_n FROM delivery_batches WHERE master_order_id = v_m AND total_amount = 100 AND delivery_fee = 20;
  IF v_n <> 1 THEN RAISE EXCEPTION 'selftest: expected 1 batch after payment, found %', v_n; END IF;
  UPDATE master_orders SET payment_status = 'paid', updated_at = now() WHERE id = v_m;
  SELECT count(*) INTO v_n FROM delivery_batches WHERE master_order_id = v_m;
  IF v_n <> 1 THEN RAISE EXCEPTION 'selftest: duplicate batch (%)', v_n; END IF;
  RAISE NOTICE 'selftest ok';
END $$;

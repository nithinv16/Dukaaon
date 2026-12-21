-- 2026-12-21 Cancel the 20 open orders placed outside the service area
-- (project xcpznnkpjgyrpbvpnvit).
--
-- On 2026-08-06 the shop "Zam zam stores" (Mysuru, buyer 9901112176) placed the
-- same Ranni Traders cart 20 times within 12 seconds: 20 cash-on-delivery orders,
-- each with its own master order and delivery batch, Rs 115 goods + Rs 2,622
-- delivery fee each, 327 km from the seller. All are still 'pending' and none
-- has a delivery partner, a pickup or a payment.
--
-- This sets the 20 orders to 'cancelled' with a reason. The existing trigger
-- trg_orders_cancel_cascade then cancels each master order and delivery batch.
-- It sends no message to the shop or the seller. 99_rollback.sql restores
-- 'pending' on all 60 rows.
BEGIN;

CREATE TEMP TABLE far_orders (id uuid PRIMARY KEY) ON COMMIT DROP;
INSERT INTO far_orders VALUES
  ('1e441021-b10c-4c86-a4ab-367ea9f8f398'),
  ('42805f15-9061-498b-9a4a-ac11a60b3363'),
  ('494dd658-b08b-4031-9050-31a7faa1c994'),
  ('5188218f-0e10-4fb8-bc91-4c49356f0954'),
  ('51efe9a7-9bd6-4960-94e5-874f2435a781'),
  ('56476e80-5232-42e3-8a3f-e7f58f453d46'),
  ('7be087fd-163a-4abd-9fc0-6aa26ad49bab'),
  ('8d18b82d-93e5-4a93-8fbb-a31fb62dfba6'),
  ('97464e55-e504-42d4-8c93-bc5e7d3a2073'),
  ('9c1204a4-e7ef-4dd1-a4be-ad0298cdf9ec'),
  ('a4be0745-44c9-4e67-9879-d063e951aba4'),
  ('aaacf035-f857-425c-9aad-c70829372487'),
  ('ac83f149-75f7-41d7-a0f8-06f359c0a31e'),
  ('be642f0f-6457-4f61-86d2-107aac71a58b'),
  ('ca0f1291-35e8-4efa-97ea-023930878fca'),
  ('e1512f13-a775-47d2-a727-86bc6445e844'),
  ('e410f59d-cda8-4fd8-a930-acc13126046a'),
  ('e76fe8de-5fb0-40fe-a00f-ee0840a928ea'),
  ('f03ac447-312c-4f60-8c6c-1f6c18c6c6e9'),
  ('febeadb6-2379-414b-9690-f217fc565c45');

-- Preflight: exactly these 20 orders, unchanged since the snapshot.
DO $pre$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n
  FROM orders o JOIN far_orders f ON f.id = o.id
  WHERE o.status = 'pending'
    AND o.payment_status = 'pending'
    AND o.payment_method = 'cod'
    AND o.user_id = 'd0adfb03-43f7-411a-a6f1-a96aba26aef0'
    AND o.seller_id = '44c43fe9-d906-479d-868f-6c23ecc05cce'
    AND o.master_order_id IS NOT NULL;
  IF n <> 20 THEN
    RAISE EXCEPTION 'preflight: expected 20 pending far orders, found %', n;
  END IF;
  SELECT count(*) INTO n
  FROM delivery_batches b JOIN orders o ON o.master_order_id = b.master_order_id JOIN far_orders f ON f.id = o.id
  WHERE b.status = 'pending' AND b.actual_pickup_time IS NULL AND b.delivery_partner_id IS NULL;
  IF n <> 20 THEN
    RAISE EXCEPTION 'preflight: expected 20 untouched delivery batches, found %', n;
  END IF;
  SELECT count(*) INTO n
  FROM master_orders m JOIN orders o ON o.master_order_id = m.id JOIN far_orders f ON f.id = o.id
  WHERE m.status = 'pending'
    AND (SELECT count(*) FROM orders c WHERE c.master_order_id = m.id) = 1;
  IF n <> 20 THEN
    RAISE EXCEPTION 'preflight: expected 20 pending single-child master orders, found %', n;
  END IF;
END
$pre$;

UPDATE orders o
   SET status = 'cancelled',
       cancellation_reason = 'Cancelled by Dukaaon: the seller does not deliver to this area',
       updated_at = now()
  FROM far_orders f
 WHERE o.id = f.id;

-- Postcheck: orders, masters and batches all cancelled.
DO $post$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM orders o JOIN far_orders f ON f.id = o.id WHERE o.status = 'cancelled';
  IF n <> 20 THEN RAISE EXCEPTION 'postcheck: % of 20 orders cancelled', n; END IF;
  SELECT count(*) INTO n FROM master_orders m JOIN orders o ON o.master_order_id = m.id JOIN far_orders f ON f.id = o.id
   WHERE m.status = 'cancelled';
  IF n <> 20 THEN RAISE EXCEPTION 'postcheck: % of 20 master orders cancelled', n; END IF;
  SELECT count(*) INTO n FROM delivery_batches b JOIN orders o ON o.master_order_id = b.master_order_id JOIN far_orders f ON f.id = o.id
   WHERE b.status = 'cancelled';
  IF n <> 20 THEN RAISE EXCEPTION 'postcheck: % of 20 delivery batches cancelled', n; END IF;
END
$post$;

COMMIT;

-- 2026-12-21 rollback: puts the 20 far orders, their master orders and their
-- delivery batches back to 'pending' (their state before 01_apply.sql).
BEGIN;

UPDATE orders SET status = 'pending', cancellation_reason = NULL, updated_at = now()
 WHERE id IN (
  '1e441021-b10c-4c86-a4ab-367ea9f8f398',
  '42805f15-9061-498b-9a4a-ac11a60b3363',
  '494dd658-b08b-4031-9050-31a7faa1c994',
  '5188218f-0e10-4fb8-bc91-4c49356f0954',
  '51efe9a7-9bd6-4960-94e5-874f2435a781',
  '56476e80-5232-42e3-8a3f-e7f58f453d46',
  '7be087fd-163a-4abd-9fc0-6aa26ad49bab',
  '8d18b82d-93e5-4a93-8fbb-a31fb62dfba6',
  '97464e55-e504-42d4-8c93-bc5e7d3a2073',
  '9c1204a4-e7ef-4dd1-a4be-ad0298cdf9ec',
  'a4be0745-44c9-4e67-9879-d063e951aba4',
  'aaacf035-f857-425c-9aad-c70829372487',
  'ac83f149-75f7-41d7-a0f8-06f359c0a31e',
  'be642f0f-6457-4f61-86d2-107aac71a58b',
  'ca0f1291-35e8-4efa-97ea-023930878fca',
  'e1512f13-a775-47d2-a727-86bc6445e844',
  'e410f59d-cda8-4fd8-a930-acc13126046a',
  'e76fe8de-5fb0-40fe-a00f-ee0840a928ea',
  'f03ac447-312c-4f60-8c6c-1f6c18c6c6e9',
  'febeadb6-2379-414b-9690-f217fc565c45')
   AND status = 'cancelled'
   AND cancellation_reason = 'Cancelled by Dukaaon: the seller does not deliver to this area';

UPDATE master_orders SET status = 'pending', updated_at = now()
 WHERE id IN (
  '03685cbf-fb63-4d2d-8ca8-1ca4246e91b0',
  '0407877b-d1b3-4101-9c80-4563991ce9d7',
  '16e37ff3-8e0f-4af7-b6a5-fc1fc8de9293',
  '225d7ed8-a450-4c35-bfe0-6ea030aca259',
  '2eccb579-3e64-47c7-b10c-aef16497f459',
  '46429342-4651-4a36-8692-7841eda732c8',
  '504deafa-e5eb-48c1-9534-00db945e7d44',
  '55c8e498-6e9c-4e97-bafa-02da4c17572d',
  '58213b75-0e6b-48b7-a6fe-5fe7d6796297',
  '8f4cbacc-907e-40cd-9727-d4ae6374d4f3',
  'a4251090-35cc-4f1d-be4f-afc4b4e60161',
  'a8a8407b-73fd-4d08-8e3a-cc04cb2f2084',
  'a9033920-9570-453c-8a95-db2b47b25f70',
  'a9831d42-d8f0-49e7-b831-3e5b7debdc23',
  'bcb4f965-72b8-4997-9fc6-ef0b016567e6',
  'c080d9bb-1ebd-4491-ad3b-5655e9896f15',
  'ce441f1e-fab9-4686-a9bf-9cd3afa66a5a',
  'db7bc0de-110e-46df-ba60-b3ea7b6559fd',
  'f2b03b3b-94d7-4368-90c6-6ca31b352539',
  'fe6a1a32-74a5-4831-a73e-9f57d725f23d')
   AND status = 'cancelled';

UPDATE delivery_batches SET status = 'pending', updated_at = now()
 WHERE id IN (
  '03c236e4-cb4d-44c0-b7ee-21f73b435f42',
  '0df58104-e8be-4530-b462-61fdce58d5d7',
  '10a27954-0a2c-49ed-86d8-65a885e9c879',
  '1b58f60c-18af-442e-b781-e64750706dfc',
  '29a64470-e769-431b-a105-17ff1da012eb',
  '414a59fb-d2db-40f5-b19e-683edc640f5a',
  '49592f74-8ea6-433c-962f-33cf1950cf43',
  '699c6e62-41f2-48bd-8e09-2526fcea6771',
  '6df6b350-9c5f-41d2-962c-6991bcb9691e',
  '705d3254-2f61-47ea-afe9-31eb701d8ae3',
  '8013370b-43da-41bd-945a-6d782a7b9838',
  '9061931f-051b-4036-a7c4-c7901e514261',
  '97a03027-11a0-400a-9f45-0457bc21bd32',
  'bc665f2f-5069-41ff-91e1-778033233e1f',
  'c07de3a1-6d4e-4a3d-861c-f73e8f93c7d6',
  'de0422b2-4e34-4097-9829-a2c06d707db6',
  'e609970f-6042-4937-b9f0-d6daa2474af5',
  'e9e8d06a-d2c6-41ca-aba0-f6b7cfd0f781',
  'f25d35f9-68b6-4798-9b83-3d6aa0906621',
  'fdd8e81d-cd2a-4d71-8624-54dd801bc97d')
   AND status = 'cancelled';

COMMIT;

-- Deterministic ShopOps seed
TRUNCATE cart_items, carts, enrichments, invoices, dual_write_domain, bulk_items,
  reports, crash_demo, refunds, inventory_reservations, work_queue,
  transformed_orders, staging_orders, order_items, orders, products, customers,
  kyc_subjects, metrics_snapshot RESTART IDENTITY CASCADE;

INSERT INTO customers (id, name, email) VALUES
  ('c1','Alice','alice@example.com'),
  ('c2','Bob','bob@example.com'),
  ('c3','Carol','carol@example.com'),
  ('c4','Dave','dave@example.com'),
  ('c5','Eve','eve@example.com'),
  ('c6','Frank','frank@example.com'),
  ('c7','Grace','grace@example.com'),
  ('c8','Heidi','heidi@example.com'),
  ('c9','Ivan','ivan@example.com'),
  ('c10','Judy','judy@example.com');

INSERT INTO products (sku, name, price, stock) VALUES
  ('sku-apple','Apple',1.50,100),
  ('sku-banana','Banana',0.75,50),
  ('sku-cherry','Cherry',2.25,25);

INSERT INTO orders (id, customer_id, total, status, created_at) VALUES
  ('order-1001','c1',15.00,'pending', now() - interval '40 days'),
  ('order-1002','c2',22.50,'pending', now() - interval '35 days'),
  ('order-1003','c3',8.00,'pending', now() - interval '2 days'),
  ('order-1004','c4',40.00,'fulfilled', now() - interval '10 days'),
  ('order-1005','c5',12.00,'pending', now() - interval '1 days'),
  ('order-1006','c6',5.50,'pending', now() - interval '50 days'),
  ('order-1007','c7',33.00,'fulfilled', now() - interval '5 days'),
  ('order-1008','c8',9.25,'pending', now() - interval '3 days'),
  ('order-1009','c9',18.75,'pending', now() - interval '60 days'),
  ('order-1010','c10',27.00,'fulfilled', now() - interval '7 days');

INSERT INTO order_items (order_id, sku, qty, unit_price) VALUES
  ('order-1001','sku-apple',10,1.50),
  ('order-1002','sku-banana',30,0.75),
  ('order-1003','sku-cherry',2,2.25),
  ('order-1004','sku-apple',20,1.50),
  ('order-1005','sku-banana',16,0.75);

INSERT INTO work_queue (payload, status) VALUES
  ('{"item":1}'::jsonb,'pending'),
  ('{"item":2}'::jsonb,'pending'),
  ('{"item":3}'::jsonb,'pending'),
  ('{"item":4}'::jsonb,'pending'),
  ('{"item":5}'::jsonb,'pending');

INSERT INTO kyc_subjects (id, schema_ok, rules_ok, payload) VALUES
  ('subject-ok', true, true, '{"name":"OK"}'),
  ('subject-bad', true, false, '{"name":"BAD"}');

INSERT INTO carts (id) VALUES ('cart-demo');

INSERT INTO metrics_snapshot (id, customers, orders, revenue)
VALUES (1, 0, 0, 0)
ON CONFLICT (id) DO UPDATE SET customers = 0, orders = 0, revenue = 0;

REFRESH MATERIALIZED VIEW metrics_dashboard;

-- Re-opening a saved invoice (Invoices → Open) needs two things the first
-- schema never stored. Run once in the Supabase SQL editor, after
-- 2026-11-23-manual-workbook-rules.sql. Safe to run twice.
--
-- The app keeps working without it: saves skip these columns, and a re-opened
-- invoice then comes back with every lot Handcrafted and no buyer's order no.

-- Buyer's order no. & date (INVOICE!I7)
alter table invoices
  add column if not exists buyer_order_no text,
  add column if not exists buyer_order_date date;

-- How each lot was made — printed in the lot block, sets its wastage ceiling
alter table invoice_lots
  add column if not exists made text not null default 'handcrafted';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoice_lots_made_check') then
    alter table invoice_lots add constraint invoice_lots_made_check check (made in ('handcrafted', 'mechanized'));
  end if;
end $$;

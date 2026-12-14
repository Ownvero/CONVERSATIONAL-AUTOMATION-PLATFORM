-- Prices are fixed in minor units. The supported currencies have two decimal places.
create table sales_catalog (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('product','service')),
  currency text not null check (currency in ('GBP','EUR','USD','AUD','CAD','NZD')),
  price int not null check (price between 0 and 99999999),
  available int,
  minutes int,
  revision int not null default 1,
  check ((kind='product' and price>0 and available is not null and available>=0 and minutes is null) or
         (kind='service' and available is null and minutes is not null and minutes between 5 and 720)),
  primary key(workspace_id,id),
  unique(workspace_id,name)
);

-- Slots are immutable (remove by closing), so all time and service changes have to
-- go through the conflict check. Resource names are independent of staff logins.
create table sales_slots (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid not null default gen_random_uuid(),
  item_id uuid not null,
  resource text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at>starts_at),
  active boolean not null default true,
  primary key(workspace_id,id),
  foreign key(workspace_id,item_id) references sales_catalog(workspace_id,id)
);
create index sales_schedule on sales_slots(workspace_id,starts_at) where active;

create table sales_bookings (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid not null default gen_random_uuid(),
  request_id uuid not null,
  contact_id uuid not null,
  slot_id uuid not null,
  original_slot_id uuid not null,
  revision int not null default 1,
  cancelled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key(workspace_id,id),
  unique(workspace_id,request_id),
  foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete cascade,
  foreign key(workspace_id,slot_id) references sales_slots(workspace_id,id),
  foreign key(workspace_id,original_slot_id) references sales_slots(workspace_id,id)
);
create unique index sales_booking_once on sales_bookings(workspace_id,slot_id) where not cancelled;
create index sales_booking_contact on sales_bookings(workspace_id,contact_id);

create table sales_gateways (
  workspace_id uuid primary key default current_setting('app.wid')::uuid references workspaces on delete cascade,
  revision uuid not null default gen_random_uuid(),
  live boolean not null,
  secret text not null
);
create table sales_orders (
  workspace_id uuid not null default current_setting('app.wid')::uuid references workspaces on delete cascade,
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  contact_id uuid,
  item_id uuid not null,
  name text not null,
  currency text not null,
  price int not null,
  live boolean not null,
  gateway_revision uuid not null,
  status text not null default 'queued' check(status in ('queued','review','open','pending','paid','expired','failed')),
  session_id text,
  payment_id text,
  checkout text not null default '',
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique(workspace_id,request_id),
  unique(workspace_id,session_id),
  unique(workspace_id,payment_id),
  foreign key(workspace_id,contact_id) references contacts(workspace_id,id) on delete set null (contact_id),
  foreign key(workspace_id,item_id) references sales_catalog(workspace_id,id)
);
create index sales_order_contact on sales_orders(workspace_id,contact_id);
create index sales_order_recent on sales_orders(workspace_id,created_at desc);

-- Distinguish verified sources from the existing manual conversion API.
alter table conversions add column evidence text not null default 'recorded'
  check (evidence in ('recorded','calendar','stripe'));

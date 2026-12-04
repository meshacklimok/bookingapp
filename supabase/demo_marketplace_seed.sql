-- MLLabz showcase marketplace dataset.
-- Fictional demo profiles, not real providers.
-- Safe to rerun: deterministic IDs and upserts.
-- Does not modify the existing supabase/seed.sql.

begin;

with org_data(slug, name, category) as (
  values
    ('mllabz-showcase-beauty-01', 'Nairobi Glow Studio', 'Beauty'),
    ('mllabz-showcase-beauty-02', 'Kilimani Beauty Loft', 'Beauty'),
    ('mllabz-showcase-beauty-03', 'Westlands Skin House', 'Beauty'),
    ('mllabz-showcase-beauty-04', 'Nakuru Beauty Bar', 'Beauty'),
    ('mllabz-showcase-beauty-05', 'Eldoret Glam Studio', 'Beauty'),

    ('mllabz-showcase-health-01', 'Afya Wellness Rooms', 'Health'),
    ('mllabz-showcase-health-02', 'Nairobi Wellness Hub', 'Health'),
    ('mllabz-showcase-health-03', 'Kilimani Recovery Studio', 'Health'),
    ('mllabz-showcase-health-04', 'Nakuru Wellness House', 'Health'),
    ('mllabz-showcase-health-05', 'Rift Valley Wellness Studio', 'Health'),

    ('mllabz-showcase-education-01', 'Soma Learning Centre', 'Education'),
    ('mllabz-showcase-education-02', 'Westlands Study Rooms', 'Education'),
    ('mllabz-showcase-education-03', 'Kilimani Skills Studio', 'Education'),
    ('mllabz-showcase-education-04', 'Nakuru Learning Hub', 'Education'),
    ('mllabz-showcase-education-05', 'Eldoret Training Rooms', 'Education'),

    ('mllabz-showcase-events-01', 'Nairobi Gatherings Studio', 'Events'),
    ('mllabz-showcase-events-02', 'Kenya Creators Collective', 'Events'),
    ('mllabz-showcase-events-03', 'Rift Valley Events Lab', 'Events'),
    ('mllabz-showcase-events-04', 'Coast Culture Sessions', 'Events'),
    ('mllabz-showcase-events-05', 'Nairobi Tech and Arts Forum', 'Events'),

    ('mllabz-showcase-sports-01', 'Peak Sports Courts', 'Sports'),
    ('mllabz-showcase-sports-02', 'Westlands Active Arena', 'Sports'),
    ('mllabz-showcase-sports-03', 'Kilimani Fitness Grounds', 'Sports'),
    ('mllabz-showcase-sports-04', 'Nakuru Play Centre', 'Sports'),
    ('mllabz-showcase-sports-05', 'Eldoret Sports Yard', 'Sports'),

    ('mllabz-showcase-other-01', 'WorkNest Meeting Rooms', 'Other'),
    ('mllabz-showcase-other-02', 'Nairobi Focus Studio', 'Other'),
    ('mllabz-showcase-other-03', 'Kilimani Creative Rooms', 'Other'),
    ('mllabz-showcase-other-04', 'Nakuru Workspace Hub', 'Other'),
    ('mllabz-showcase-other-05', 'Eldoret Project Rooms', 'Other')
)
insert into public.organizations
  (id, name, slug, description, category, status)
select
  md5('mllabz-showcase-org:' || slug)::uuid,
  name,
  slug,
  'Fictional showcase profile for marketplace preview and testing. This is not a real provider.',
  category,
  'approved'::public.org_status
from org_data
on conflict (id) do update set
  name = excluded.name,
  slug = excluded.slug,
  description = excluded.description,
  category = excluded.category,
  status = excluded.status;

with orgs as (
  select
    o.id as org_id,
    o.slug,
    o.category,
    row_number() over (
      partition by o.category order by o.slug
    ) as org_no
  from public.organizations o
  where o.slug like 'mllabz-showcase-%'
),
listing_numbers as (
  select generate_series(1, 5) as n
),
listing_data as (
  select
    o.*,
    l.n,
    case o.category
      when 'Beauty' then
        (array[
          'Signature Beauty Session',
          'Skin Care Consultation',
          'Nail Care Appointment',
          'Makeup Studio Session',
          'Beauty Treatment Suite'
        ])[l.n]
      when 'Health' then
        (array[
          'Wellness Room Session',
          'Guided Stretching Session',
          'Recovery Studio Slot',
          'Mindfulness Session',
          'Private Wellness Space'
        ])[l.n]
      when 'Education' then
        (array[
          'Quiet Study Room',
          'Small Group Learning Room',
          'Training Room Session',
          'Computer Practice Room',
          'Workshop Space Booking'
        ])[l.n]
      when 'Events' then
        (array[
          'Community Networking Evening',
          'Creative Skills Workshop',
          'Local Culture Showcase',
          'Technology and Innovation Meetup',
          'Professional Learning Forum'
        ])[l.n]
      when 'Sports' then
        (array[
          'Court Booking',
          'Indoor Training Session',
          'Team Practice Slot',
          'Recreation Pitch Booking',
          'Fitness Activity Space'
        ])[l.n]
      else
        (array[
          'Meeting Room Booking',
          'Private Work Desk Session',
          'Creative Studio Booking',
          'Small Team Workspace',
          'Project Planning Room'
        ])[l.n]
    end as listing_title,
    (array[
      'Nairobi CBD, Kenya',
      'Westlands, Nairobi, Kenya',
      'Kilimani, Nairobi, Kenya',
      'Nakuru Town, Kenya',
      'Eldoret Town, Kenya'
    ])[((o.org_no::integer + l.n - 2) % 5) + 1] as listing_location
  from orgs o
  cross join listing_numbers l
)
insert into public.services (
  id, org_id, title, description, category, booking_mode,
  price_cents, currency, duration_min, buffer_min, capacity,
  location, is_active, event_starts_at, event_ends_at
)
select
  md5('mllabz-showcase-service:' || slug || ':' || n)::uuid,
  org_id,
  listing_title,
  'Fictional demo listing for preview and testing. Confirm actual availability and details with a real provider before relying on this listing.',
  category,
  case when category = 'Events'
    then 'event'::public.booking_mode
    else 'resource'::public.booking_mode
  end,
  case category
    when 'Beauty' then (2500 + n * 500) * 100
    when 'Health' then (1500 + n * 500) * 100
    when 'Education' then (500 + n * 300) * 100
    when 'Events' then 0
    when 'Sports' then (1000 + n * 500) * 100
    else (800 + n * 400) * 100
  end,
  'KES',
  case when category = 'Events' then 120
       when category = 'Sports' then 60
       else 60
  end,
  0,
  case when category = 'Sports' then 4 else 1 end,
  listing_location,
  true,
  case when category = 'Events'
    then date_trunc('day', now())
       + ((14 + org_no * 5 + n * 2) * interval '1 day')
       + interval '10 hours'
    else null
  end,
  case when category = 'Events'
    then date_trunc('day', now())
       + ((14 + org_no * 5 + n * 2) * interval '1 day')
       + interval '12 hours'
    else null
  end
from listing_data
on conflict (id) do update set
  org_id = excluded.org_id,
  title = excluded.title,
  description = excluded.description,
  category = excluded.category,
  booking_mode = excluded.booking_mode,
  price_cents = excluded.price_cents,
  currency = excluded.currency,
  duration_min = excluded.duration_min,
  buffer_min = excluded.buffer_min,
  capacity = excluded.capacity,
  location = excluded.location,
  is_active = excluded.is_active,
  event_starts_at = excluded.event_starts_at,
  event_ends_at = excluded.event_ends_at;

-- Two available ticket tiers for each showcase event.
-- Stable tier IDs make repeated runs idempotent.
insert into public.ticket_tiers (
  id, service_id, name, price_cents, quantity, sold
)
select
  md5('mllabz-showcase-tier:' || s.id::text || ':' || t.name)::uuid,
  s.id,
  t.name,
  t.price_cents,
  t.quantity,
  0
from public.services s
join public.organizations o on o.id = s.org_id
cross join (
  values
    ('Standard', 250000, 100),
    ('Premium', 600000, 25)
) as t(name, price_cents, quantity)
where o.slug like 'mllabz-showcase-%'
  and s.booking_mode = 'event'
on conflict (id) do update set
  name = excluded.name,
  price_cents = excluded.price_cents,
  quantity = greatest(public.ticket_tiers.sold, excluded.quantity);

commit;

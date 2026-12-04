-- Removes only the dedicated MLLabz showcase organizations.
-- Refuses cleanup if showcase organizations have bookings, payments, or tickets.
-- Preserves the existing Demo Events Ltd organization.

begin;

do $$
declare
  v_booking_count bigint;
  v_payment_count bigint;
  v_ticket_count bigint;
begin
  select count(*) into v_booking_count
  from public.bookings b
  where b.org_id in (
    select id from public.organizations
    where slug like 'mllabz-showcase-%'
  )
  or b.service_id in (
    select s.id
    from public.services s
    join public.organizations o on o.id = s.org_id
    where o.slug like 'mllabz-showcase-%'
  );

  select count(*) into v_payment_count
  from public.payments p
  where p.org_id in (
    select id from public.organizations
    where slug like 'mllabz-showcase-%'
  )
  or p.booking_id in (
    select b.id
    from public.bookings b
    where b.org_id in (
      select id from public.organizations
      where slug like 'mllabz-showcase-%'
    )
    or b.service_id in (
      select s.id
      from public.services s
      join public.organizations o on o.id = s.org_id
      where o.slug like 'mllabz-showcase-%'
    )
  );

  select count(*) into v_ticket_count
  from public.tickets t
  where t.org_id in (
    select id from public.organizations
    where slug like 'mllabz-showcase-%'
  )
  or t.booking_id in (
    select b.id
    from public.bookings b
    where b.org_id in (
      select id from public.organizations
      where slug like 'mllabz-showcase-%'
    )
    or b.service_id in (
      select s.id
      from public.services s
      join public.organizations o on o.id = s.org_id
      where o.slug like 'mllabz-showcase-%'
    )
  );

  if v_booking_count > 0 or v_payment_count > 0 or v_ticket_count > 0 then
    raise exception
      'Cleanup stopped: bookings=%, payments=%, tickets=%. Review these records before cleanup.',
      v_booking_count, v_payment_count, v_ticket_count;
  end if;

  delete from public.organizations
  where slug like 'mllabz-showcase-%';
end;
$$;

commit;

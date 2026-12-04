alter table public.field_records
  drop constraint if exists field_records_record_type_check;

alter table public.field_records
  add constraint field_records_record_type_check
  check (record_type in ('measurement', 'field_note', 'movement'));

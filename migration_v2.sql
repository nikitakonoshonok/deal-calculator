-- Миграция для калькулятора v2. Запускать после новой схемы.
-- Добавляет C5 (базовая поддержка) отдельно от поддержки ДМР.
alter table public.vehicle_trims
  add column if not exists base_support numeric(14,2) not null default 0;

-- Индексы для поиска истории по нормализованному телефону и датам.
create index if not exists deals_client_phone_snapshot_idx
  on public.deals(client_phone_snapshot);

-- Убедимся, что у всех комплектаций есть все четыре правила ДМР.
insert into public.support_rules(trim_id, rule_code, rule_label, amount)
select t.id, r.rule_code, r.rule_label, 0
from public.vehicle_trims t
cross join (values
 ('direct_discount','Прямая скидка'),
 ('trade_in','Трейд-ин'),
 ('casco','КАСКО'),
 ('high_rate_credit','Кредит высокий %')
) as r(rule_code,rule_label)
on conflict (trim_id,rule_code) do nothing;

import { SCHOOL_TIME_ZONE, type StaffPackage, type StudentPackage } from '@govolley/shared-types';

const schoolTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: SCHOOL_TIME_ZONE, dateStyle: 'short', timeStyle: 'short',
});

export function PackageList({ items }: { items: (StudentPackage | StaffPackage)[] }) {
  return <ul className="grid gap-4 sm:grid-cols-2">
    {items.map((item) => <li key={item.id} className="rounded-2xl border border-white/20 bg-black/20 p-5 space-y-2">
      <h3 className="font-semibold">Абонемент №{item.id}</h3>
      <p className="text-lg text-brand-lime">Осталось {item.remaining} из {item.sessions} занятий</p>
      <p className="text-white/70">{item.startsOn && item.endsOn
        ? `С ${item.startsOn.split('-').reverse().join('.')} по ${item.endsOn.split('-').reverse().join('.')} · время Пхукета`
        : 'Срок ещё не начат'}</p>
      {'activation' in item && <div className="pt-3 border-t border-white/10 text-sm space-y-1">
        <p>{item.activation.reason} · получено {item.activation.paidBaht} ฿</p>
        <p>Выдал сотрудник №{item.activation.actorId}</p>
        <p>{schoolTime.format(new Date(item.activation.createdAt))} · время Пхукета</p>
      </div>}
    </li>)}
  </ul>;
}

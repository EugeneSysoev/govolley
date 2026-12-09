'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSession } from 'next-auth/react';
import {
  ActivatePackageSchema, PackageStudentSchema, StaffPackageSchema,
  packagePrices, type ActivatePackage,
} from '@govolley/shared-types';
import { api, ApiError } from '@/lib/api';
import { PackageList } from '@/components/packages/package-list';
import { usePackageData } from '@/components/packages/use-package-data';

const directory = '/packages/students';
const students = PackageStudentSchema.array();
const history = StaffPackageSchema.array();
const field = 'block w-full mt-2 rounded-xl bg-black border border-white/30 p-3';
const button = 'rounded-xl px-5 py-3 bg-brand-lime text-black font-bold disabled:opacity-50';

function pendingPurchase(key: string) {
  const stored = sessionStorage.getItem(key);
  return stored ? ActivatePackageSchema.parse(JSON.parse(stored)) : null;
}

function clearPurchase(key: string, requestId: string) {
  // A previous student view can finish after a retry and a new purchase.
  if (pendingPurchase(key)?.requestId === requestId) sessionStorage.removeItem(key);
}

function StudentAccount({ token, studentId, actorId }: { token: string; studentId: string; actorId: string }) {
  const path = directory + '/' + studentId;
  const { data, error, reload } = usePackageData(path, history, token);
  const key = `package-activation:${actorId}:${studentId}`;
  const [pending, setPending] = useState(() => pendingPurchase(key));
  const [sessions, setSessions] = useState<5 | 10>(pending?.sessions ?? 5);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function activate() {
    if (busy || (!paid && !pending)) return;
    let action: ActivatePackage | null = pending;
    setBusy(true);
    setMessage('');
    try {
      // A lost response must not turn a retry, even after reload, into a second purchase.
      action ??= { sessions, requestId: crypto.randomUUID(), paymentReceived: true };
      sessionStorage.setItem(key, JSON.stringify(action));
      setPending(action);
      const issued = await api(path, StaffPackageSchema, { method: 'POST', body: JSON.stringify(action) }, token);
      clearPurchase(key, action.requestId);
      setPending(null);
      setPaid(false);
      setMessage(`Выдан абонемент №${issued.id}`);
      reload();
    } catch (err) {
      if (action && err instanceof ApiError && [400, 404, 409].includes(err.status)) {
        clearPurchase(key, action.requestId);
        setPending(null);
        setPaid(false);
      }
      setMessage(err instanceof ApiError ? err.message : 'Не удалось подтвердить выдачу.');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p role="alert">{error} <button onClick={reload} className="underline">Обновить</button></p>;
  if (!data) return <p>Загрузка абонементов…</p>;
  return <>
    <div className="p-5 rounded-2xl border border-white/20 space-y-4">
      <h2 className="text-xl font-bold">Выдача абонемента</h2>
      <label className="block">Тариф
        <select className={field} value={sessions} disabled={busy || !!pending}
          onChange={(event) => { setSessions(event.target.value === '10' ? 10 : 5); setPaid(false); setMessage(''); }}>
          {([5, 10] as const).map((n) => <option key={n} value={n}>{n} занятий · {packagePrices[n]} ฿</option>)}
        </select>
      </label>
      {pending ? <p>Выдача ожидает подтверждения. Повтор не создаст второй абонемент.</p>
        : <label className="block"><input type="checkbox" checked={paid} disabled={busy}
            onChange={(event) => { setPaid(event.target.checked); setMessage(''); }} /> Получено {packagePrices[sessions]} ฿ на месте</label>}
      <button className={button} disabled={busy || (!paid && !pending)} onClick={() => void activate()}>
        {busy ? 'Сохраняем…' : pending ? 'Повторить подтверждение' : 'Выдать абонемент'}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
    <h2 className="text-xl font-bold">Абонементы и история оплаты</h2>
    {data.length ? <PackageList items={data} /> : <p>У ученика пока нет абонементов.</p>}
  </>;
}

function Directory({ token, actorId }: { token: string; actorId: string }) {
  const { data, error, reload } = usePackageData(directory, students, token);
  const [selected, setSelected] = useState('');
  if (error) return <p role="alert">{error} <button onClick={reload} className="underline">Обновить</button></p>;
  if (!data) return <p>Загрузка учеников…</p>;
  const student = data.find((item) => String(item.id) === selected);
  return <>
    <label className="block">Ученик
      <select className={field} value={student ? selected : ''} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Выберите ученика</option>
        {data.map((person) => <option key={person.id} value={person.id}>
          {[person.firstName, person.lastName, person.username && '@' + person.username, '№' + person.id].filter(Boolean).join(' ')}
        </option>)}
      </select>
    </label>
    {student && <StudentAccount key={student.id} token={token} actorId={actorId} studentId={selected} />}
  </>;
}

export default function StaffPackagesPage() {
  const { data: session, status } = useSession();
  return <main className="min-h-screen pt-40 pb-20 px-4 text-brand-white">
    <div className="max-w-3xl mx-auto space-y-6">
      <Link href="/profile" className="text-brand-lime underline">← Профиль</Link>
      <h1 className="text-3xl font-bold">Абонементы учеников</h1>
      {status === 'loading' ? <p>Загрузка…</p> : session?.accessToken
        ? <Directory key={session.user.id} token={session.accessToken} actorId={session.user.id} />
        : <p>Войдите в аккаунт сотрудника.</p>}
    </div>
  </main>;
}

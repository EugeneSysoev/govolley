import { PackageSchema } from '@govolley/shared-types';
import { PackageList } from '@/components/packages/package-list';
import { usePackageData } from '@/components/packages/use-package-data';

const packages = PackageSchema.array();

export function ProfilePackages({ token }: { token: string }) {
  const { data, error, reload } = usePackageData('/packages/me', packages, token);
  return <section aria-label="Мои абонементы" className="mt-8 space-y-4 text-white">
    <h2 className="text-2xl font-bold">Мои абонементы</h2>
    {error ? <p role="alert">Не удалось загрузить абонементы. <button className="text-brand-lime underline" onClick={reload}>Повторить</button></p>
      : !data ? <p>Загрузка…</p>
      : data.length ? <PackageList items={data} />
      : <p className="text-white/70">У вас пока нет абонементов.</p>}
  </section>;
}

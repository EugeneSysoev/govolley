import { act, fireEvent, render, screen } from '@testing-library/react';
import StaffPackagesPage from '@/app/staff/packages/page';
import { api, ApiError } from '@/lib/api';

jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: { id: '9' }, accessToken: 'coach' } }),
}));
jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), api: jest.fn() }));

it.each(['success', 'conflict'])('keeps purchase B retryable when a delayed %s for purchase A arrives', async (outcome) => {
  sessionStorage.clear();
  const first = Promise.withResolvers<{ id: number }>();
  const requests: string[] = [];
  jest.mocked(api).mockImplementation(async (path, _schema, options) => {
    if (path === '/packages/students') return [{ id: 1, firstName: 'One' }, { id: 2, firstName: 'Two' }];
    if (options?.method !== 'POST') return [];
    requests.push(JSON.parse(String(options.body)).requestId);
    if (requests.length === 1) return first.promise;
    if (requests.length === 3) throw new Error('Response lost');
    return { id: requests.length === 2 ? 11 : 12 };
  });

  const view = render(<StaffPackagesPage />);
  async function select(id: string) {
    const students = await screen.findByRole('combobox', { name: 'Ученик' });
    await act(async () => {
      fireEvent.change(students, { target: { value: id } });
    });
  }
  async function buy() {
    fireEvent.click(await screen.findByRole('checkbox'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Выдать абонемент' }));
    });
  }
  async function retry() {
    const confirmButton = await screen.findByRole('button', { name: 'Повторить подтверждение' });
    await act(async () => {
      fireEvent.click(confirmButton);
    });
  }
  await select('1');
  await buy();
  await select('2');
  await select('1');
  await retry();
  await screen.findByText('Выдан абонемент №11');
  await buy();
  await screen.findByText('Не удалось подтвердить выдачу.');
  await act(async () => {
    if (outcome === 'success') first.resolve({ id: 11 });
    else first.reject(new ApiError(409, 'Conflict'));
  });

  view.unmount();
  render(<StaffPackagesPage />);
  await select('1');
  await retry();
  await screen.findByText('Выдан абонемент №12');
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[2]).not.toEqual(requests[0]);
  expect(requests[3]).toEqual(requests[2]);
});

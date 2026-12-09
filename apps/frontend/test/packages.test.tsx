import { render, screen, within } from '@testing-library/react';
import { ProfilePackages } from '@/app/profile/profile-packages';
import { api } from '@/lib/api';

jest.mock('@/lib/api', () => ({ api: jest.fn() }));

it('shows independent purchases and hides the previous account’s packages during a session change', async () => {
  jest.mocked(api).mockResolvedValueOnce([
    { id: 1, sessions: 5, remaining: 5, startsOn: null, endsOn: null },
    { id: 2, sessions: 5, remaining: 5, startsOn: null, endsOn: null },
  ]).mockResolvedValueOnce([]);
  const view = render(<ProfilePackages token="first" />);
  const cards = await screen.findAllByRole('listitem');
  expect(cards).toHaveLength(2);
  expect(within(cards[0]).getByText('Абонемент №1')).toBeVisible();
  expect(within(cards[1]).getByText('Абонемент №2')).toBeVisible();
  expect(screen.getAllByText('Осталось 5 из 5 занятий')).toHaveLength(2);
  expect(screen.getAllByText('Срок ещё не начат')).toHaveLength(2);
  view.rerender(<ProfilePackages token="second" />);
  expect(screen.queryByRole('listitem')).toBeNull();
  expect(await screen.findByText('У вас пока нет абонементов.')).toBeVisible();
});

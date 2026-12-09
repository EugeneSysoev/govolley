import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startBrowserRuntime } from './browser-runtime.mjs';

const { expect } = createRequire(new URL('../apps/frontend/package.json', import.meta.url))('@playwright/test');
const runtime = await startBrowserRuntime({ backendPort: 56090, frontendPort: 56091, secret: 'package-browser-test-only' });
const { base, db, browser, sessions } = runtime;
const users = [], sessionIds = [], errors = [];
const now = Date.now();

async function login(role, id) {
  const identity = { id, first_name: 'Package ' + role };
  const user = await db.user.create({ data: { role, telegramId: String(id), firstName: identity.first_name, skillLevel: 'BEGINNER', balance: 777 } });
  users.push(user.id);
  const context = await browser.newContext({ timezoneId: 'America/New_York', viewport: { width: 390, height: 844 } });
  await context.route('https://t.me/**', (route) => route.abort());
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base + '/auth/signin');
  const initialized = page.waitForResponse((r) => r.url() === base + '/api/bot-auth/init-session' && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Войти через Telegram', exact: true }).click();
  const { sessionId } = await (await initialized).json();
  sessionIds.push(sessionId);
  await sessions.confirm(sessionId, identity);
  await page.waitForURL('**/profile');
  return { page, id: user.id };
}

try {
  const learner = await login('USER', now);
  const profile = learner.page;
  await expect(profile.getByText('У вас пока нет абонементов.')).toBeVisible();
  await expect(profile.getByRole('link', { name: 'Абонементы учеников' })).toHaveCount(0);
  const coach = await login('COACH', now + 1);
  const page = coach.page;
  await page.getByRole('link', { name: 'Абонементы учеников' }).click();
  const student = page.getByRole('combobox', { name: 'Ученик' });
  await expect(student).toBeVisible({timeout: 10000}).catch(async (error) => {
    console.log('Staff page:', (await page.locator('main').innerText()).slice(0, 400), errors);
    throw error;
  });
  await student.selectOption(String(learner.id));
  await expect(page.getByText('У ученика пока нет абонементов.')).toBeVisible();
  const issue = page.getByRole('button', { name: 'Выдать абонемент' });
  await expect(issue).toBeDisabled();
  await page.getByLabel('Получено 2200 ฿ на месте').check();

  // Lose the response after a real commit. A reload must retain the request id.
  const path = base + '/api/packages/students/' + learner.id;
  const keys = [];
  page.on('request', (request) => {
    if (request.url() === path && request.method() === 'POST') keys.push(request.postDataJSON().requestId);
  });
  await page.route(path, async (route) => {
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    await route.abort();
  }, { times: 1 });
  await issue.click();
  await expect(page.getByText('Не удалось подтвердить выдачу.')).toBeVisible();
  await page.reload();
  await student.selectOption(String(learner.id));
  await page.getByRole('button', { name: 'Повторить подтверждение' }).click();
  await expect(page.getByText(/Выдан абонемент №/)).toBeVisible();
  await expect(page.getByText('Оплата на месте · получено 2200 ฿')).toHaveCount(1);
  await expect(page.getByText('Выдал сотрудник №' + coach.id)).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Тариф' }).selectOption('10');
  await expect(issue).toBeDisabled();
  await page.getByLabel('Получено 4000 ฿ на месте').check();
  await issue.click();
  await expect(page.getByText('Оплата на месте · получено 4000 ฿')).toBeVisible();
  await expect(page.getByText(/время Пхукета/)).toHaveCount(2);
  assert.equal(keys.length, 3);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
  await profile.reload();
  const section = profile.getByRole('region', { name: 'Мои абонементы' });
  await expect(section.getByText('Осталось 5 из 5 занятий')).toBeVisible();
  await expect(section.getByText('Осталось 10 из 10 занятий')).toBeVisible();
  await expect(section.getByText('Срок ещё не начат')).toHaveCount(2);
  await expect(section.getByText(/Выдал сотрудник/)).toHaveCount(0);
  await profile.goto(base + '/staff/packages');
  await expect(profile.getByRole('alert').filter({ hasText: 'Недостаточно прав' })).toBeVisible();
  await expect(profile.getByRole('combobox', { name: 'Ученик' })).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('PASS: unbooked learner, signed-in coach, lost response/reload/retry, two paid packages, separate student balances, staff access denied');
} finally {
  await runtime.close(async () => {
    await db.authSession.deleteMany({ where: { id: { in: sessionIds } } });
    await db.packageActivation.deleteMany({ where: { studentId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  });
}

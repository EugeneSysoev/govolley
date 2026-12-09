# #8 — изменение уровня ученика сотрудником

9 декабря 2026. Ветка `codex/mvp-issue-8`, база `7e8736afa45793cb3eccaa10072c28387db88cd5`, WIP `5e3e22d`, проверенный код `a80d92726800b8225391dfbee422cf1a225885a7`. Сценарии MVP 18 и 24. Готово к независимому ревью и интеграции.

## Реализация и критерии

- Экран участников позволяет выбрать ученика, задать BEGINNER, INTERMEDIATE или ADVANCED и указать основание. Сохранённый уровень виден у всех записей этого ученика на экране и в его профиле. Существующий isLevelVerified не меняется.
- PATCH /api/users/:userId/skill-level принимает только skillLevel, reason и UUID requestId. Сервер под блокировкой User проверяет текущую роль COACH/ADMIN и запрещает менять NOT_SET до анкеты. Блокировки по возрастанию id совместимы с проверкой уровня при записи. Изменение и история SkillLevelChange с actorId, learnerId, временем, основанием и обоими уровнями атомарны. Успешный повтор возвращает текущий уровень, несовпадающая команда с тем же ключом получает 409.
- HTTP подтверждает сохранность оплаченной записи целиком и активного места, возможность отмены, отказ в новой записи и повторной записи в старую группу, успех в новой. Проверены обе роли, снятие прав, обычный пользователь, защищённые поля, запрет повторной анкеты, параллельный дубль и отложенный повтор после исправления.

## Проверки

Windows, Node 24.22.1, Bun 1.4.2, PostgreSQL на loopback, только выделенные issue8, issue8_empty и issue8_legacy. Собственные зависимости bun install --frozen-lockfile. Для HTTP применён NODE_OPTIONS=--experimental-vm-modules.

| Команда из соответствующего workspace | Результат |
| --- | --- |
| backend bun run test:integration participants.postgres-spec.ts | 8 декабря RED 404, затем 6/6. 9 декабря расширенный набор 9/9 PASS |
| backend bun run test:integration core.postgres-spec.ts | 28/28 PASS |
| shared-types bun run build и lint, backend и frontend bun run typecheck, lint, build | PASS. Восемь предупреждений frontend lint вне изменённой страницы. Первый Next build после генерации страниц завершился SecurityFatalError с предупреждением об уязвимости Next.js 16.4.2. Повтор той же команды прошёл с предупреждением. Версия и lockfile не менялись |
| frontend bun run test --testMatch '**/test/**/*.test.ts' '**/test/**/*.test.tsx' | 9 наборов, 40/40 PASS |
| node scripts/participants.browser.mjs | PASS на настоящих Nest, production Next и Chrome, TEST_BACKEND_PORT=56080, TEST_FRONTEND_PORT=56081, BACKEND_URL=http://127.0.0.1:56080. Два входа с подстановкой только внешнего Telegram-подтверждения. Выбор второго ученика, обязательное основание, смена и reload, прежний уровень другого ученика, новый уровень в собственном профиле, отметки и оплата |
| TEST_MIGRATION_ISSUE=issue8 node .mvp-local/level-migrations.mjs | Временная локальная копия scripts/booking-migrations.mjs с cutoff 20261208000800 и проверками User и SkillLevelChange. 14 миграций PASS на каждой БД. На legacy перед новой миграцией созданы пользователи с подтверждённым INTERMEDIATE и NOT_SET, старые BALANCE и CASH. Все поля User и исходные данные Booking сохранены, оплаты не добавлены, история уровней пуста |
| git diff --check 7e8736a, node --check scripts/participants.browser.mjs | PASS |

## Интеграция

Сохранить обе новые связи User и модель SkillLevelChange в schema.prisma, экспорт level-change.js в shared-types. Применить 20261208000800_skill_level_change через migrate deploy, выполнить prisma generate и сборку shared-types. Проверить совместимость с параллельной #9. Общая инфраструктура не менялась. Обновление Next.js требует отдельной проверки.

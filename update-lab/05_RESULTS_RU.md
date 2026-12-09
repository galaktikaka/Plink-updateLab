# Результаты

## Локальные проверки

| Проверка | Результат |
|---|---|
| `node test_state.cjs` | `pass` — переходы, байтовые границы, resume при совпадении package ID/version/SHA, сброс при несовпадении каждого поля, duplicate start, stale generation, integrity fail-closed, rollback success/failure |
| `node test_contrast.cjs` | `pass` — контраст выбранных текстовых, кнопочных и focus токенов light/dark |
| `node --check update-core.js` | `pass` |
| `node --check update.js` | `pass` |
| `git diff --check` | `pass` |
| OneDrive route contract | `pass` в mock: локальный staging для временного пакета; отказ для OneDrive install target |
| Browser self-review, темы, клавиатура, 200% zoom, реальные скриншоты | `not_evaluated` |
| Нативный Windows E2E | `not_evaluated` |
| Версия установленного Плика r8 | `not_evaluated` |
| SHA исходного ZIP | `not_evaluated` — ZIP не найден в рабочем каталоге; SHA семи файлов из `PACK.json` сверены |

Исходный baseline PASS был статической проверкой offline/списка состояний. Он сохранён отдельно и не выдаётся за UX-приёмку. Raw stdout/stderr локальных запусков находятся в `evidence/logs/`.

## Результат mock-сценариев

Тестами покрыты happy path, отсутствие обновления, сетевой сбой/TLS, прерывание и повтор, mismatch package ID/version/SHA по отдельности, неверная целостность, недостаток места, OneDrive staging fallback, OneDrive install отказ, права записи, работающий процесс, неподдерживаемая сборка, ошибка установки с успешным и неуспешным rollback, старая версия, другой диск и поздний ответ. Исполнение отдельных UI-сценариев в реальном браузере осталось `not_evaluated`.

## Установленная версия

Mock демонстрирует состояние версии внутри страницы. Успешный сценарий меняет только demo-state; успешный rollback сохраняет предыдущую mock-версию. При rollback failure состояние показывается как неизвестное, и новая mock-попытка блокируется. Реальные файлы Плика этим кодом не открываются и не меняются.

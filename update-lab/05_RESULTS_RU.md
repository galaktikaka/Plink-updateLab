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
| Визуальный просмотр пользовательских кадров light/dark/200% | `reviewed`; кадры в `evidence/screenshots/` |
| Просмотр свежих оригиналов failed-step light/dark | `pass` для видимого состояния; приложенные обработанные копии не служат пиксельным доказательством |
| Нативный Windows E2E | `not_evaluated` |
| Версия установленного Плика r8 | `not_evaluated` |
| SHA исходного ZIP | `not_evaluated` — ZIP не найден в рабочем каталоге; SHA семи файлов из `PACK.json` сверены |

Исходный baseline PASS был статической проверкой offline/списка состояний. Он сохранён отдельно и не выдаётся за UX-приёмку. Raw stdout/stderr локальных запусков находятся в `evidence/logs/`. Свежие оригиналы failed-step light/dark просмотрены: ошибочный шаг выделен, следующие не завершены. В комплекте — обработанные копии со скрытым адресом и изменённым разрешением; ограничения указаны в описании скриншотов.

## Результат mock-сценариев

Reducer-тестами покрыты успешное обновление, отсутствие обновления, сетевые/дисковые/permission ошибки, прерывание и повтор, mismatch package ID/version/SHA, integrity fail-closed, duplicate start, stale generation, пауза, оба исхода rollback и OneDrive route contract. Наличие остальных вариантов в UI проверяется статически; это не равнозначно независимому прогону всех сценариев в браузере. Свежие исходные кадры failed-step обеих тем просмотрены, полный интерактивный прогон остаётся `not_evaluated`.

## Установленная версия

Mock демонстрирует состояние версии внутри страницы. Успешный сценарий меняет только demo-state; успешный rollback сохраняет предыдущую mock-версию. При rollback failure состояние показывается как неизвестное, и новая mock-попытка блокируется. Реальные файлы Плика этим кодом не открываются и не меняются.

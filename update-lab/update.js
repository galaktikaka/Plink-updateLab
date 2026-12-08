(function () {
  "use strict";

  const Core = window.PlicUpdateCore;
  const $ = (selector) => document.querySelector(selector);
  const PHASE_LABELS = {
    idle: "Готово к проверке",
    checking: "Этап 1 из 5 · Проверка",
    downloading: "Этап 2 из 5 · Загрузка",
    paused: "Загрузка приостановлена",
    verifying: "Этап 3 из 5 · Проверка файла",
    installing: "Этап 4 из 5 · Установка (mock)",
    rollback: "Этап 5 из 5 · Откат (mock)",
    done: "Демонстрация завершена",
    error: "Нужна проверка"
  };
  const STEP_ORDER = ["checking", "downloading", "verifying", "installing", "rollback", "done", "error"];
  const TOTAL_BYTES = 5600000;
  const stateText = $("#details-output code");
  let state = { ...Core.INITIAL_STATE };
  const attempts = new Map();
  let transportSequence = 0;
  let transportPaused = false;
  let resumeWaiters = [];

  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  async function waitWhilePaused() {
    while (transportPaused) await new Promise((resolve) => resumeWaiters.push(resolve));
  }

  function emit(type, payload, generation) {
    transportSequence += 1;
    state = Core.reduce(state, { ...payload, type, generation, eventSequence: transportSequence });
    render();
  }

  function bytes(value) {
    return new Intl.NumberFormat("ru-RU").format(value);
  }

  function phaseCopy() {
    if (state.errorCode && (state.phase === "error" || state.phase === "rollback")) {
      const copy = Core.ERROR_COPY[state.errorCode];
      return { title: copy.title, body: copy.message, hint: copy.action };
    }
    if (state.phase === "checking") return { title: "Проверяем обновление", body: "Сверяем доступность и совместимость демонстрационной сборки.", hint: "Проверка выполняется." };
    if (state.phase === "downloading") return { title: "Загружаем обновление", body: "Показываем полученные байты. Файл существует только в mock-сценарии.", hint: "Не закрывайте окно, если хотите увидеть ход демонстрации." };
    if (state.phase === "paused") return { title: "Загрузка приостановлена", body: "Полученные байты сохранены в mock-сессии. Продолжение возобновит загрузку с этого места.", hint: "Нажмите «Продолжить загрузку», чтобы продолжить." };
    if (state.phase === "verifying") return { title: "Проверяем целостность", body: "До успешной проверки установка не начинается.", hint: "Проверка выполняется." };
    if (state.phase === "installing") return { title: "Имитируем установку", body: "Настоящие файлы и версия Плика не меняются.", hint: "Установка выполняется только внутри демонстрации." };
    if (state.phase === "rollback") return { title: "Возвращаем предыдущее состояние", body: "Симулируем откат после ошибки установки.", hint: "Дождитесь результата отката." };
    if (state.phase === "done" && state.outcome === "installed") return { title: "Демонстрация установки завершена", body: "Внутри макета показана новая demo-версия. Плик на устройстве не обновлялся.", hint: "Можно выбрать другой сценарий и начать заново." };
    if (state.phase === "done" && state.outcome === "rolled_back") return { title: "Откат mock завершён", body: "Установка не применена; демонстрация сохранила прежнюю версию.", hint: "Можно выбрать другой сценарий и начать заново." };
    if (state.phase === "done" && state.outcome === "no_update") return { title: "Обновлений нет", body: "Проверка завершена. Установленная версия не менялась.", hint: "Можно проверить другой сценарий." };
    if (state.phase === "error") return { title: "Попытка остановлена", body: "Пакет не установлен. Установленная версия не менялась.", hint: "Проверьте причину выше и запустите безопасный повтор." };
    return { title: "Перед началом можно выбрать сценарий", body: "Это макет: реальные файлы и установленная версия не меняются.", hint: "Выберите сценарий и запустите демонстрацию." };
  }

  function renderDetails() {
    const diagnostics = {
      code: state.errorCode,
      phase: state.phase,
      generation: state.generation,
      eventSequence: state.eventSequence,
      scenario: state.scenario,
      installLocation: $("#install-location").value,
      receivedBytes: state.receivedBytes,
      totalBytes: state.totalBytes,
      installedVersion: state.installedVersion,
      targetVersion: state.targetVersion,
      outcome: state.outcome,
      transport: "mock; no network request",
      details: state.details || {}
    };
    stateText.textContent = JSON.stringify(diagnostics, null, 2);
  }

  function renderSteps() {
    const activePhase = state.phase === "paused" ? "downloading" : state.phase;
    const activeIndex = STEP_ORDER.indexOf(activePhase);
    document.querySelectorAll("#journey-steps li").forEach((item) => {
      const index = STEP_ORDER.indexOf(item.dataset.phase);
      item.classList.toggle("is-current", item.dataset.phase === activePhase);
      item.classList.toggle("is-complete", index >= 0 && activeIndex >= 0 && index < activeIndex);
      if (item.dataset.phase === activePhase) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
  }

  function render() {
    const copy = phaseCopy();
    $("#phase-label").textContent = PHASE_LABELS[state.phase] || "Статус обновления";
    $("#message-title").textContent = copy.title;
    $("#message-body").textContent = copy.body;
    $("#action-hint").textContent = copy.hint;
    $("#progress").value = state.totalBytes ? state.receivedBytes / state.totalBytes : 0;
    $("#progress").setAttribute("aria-valuetext", `${bytes(state.receivedBytes)} из ${bytes(state.totalBytes)} байт`);
    $("#progress-bytes").textContent = `${bytes(state.receivedBytes)} из ${bytes(state.totalBytes)} байт`;
    $("#progress-label").textContent = state.phase === "error" && state.errorCode === "UPDATE-NETWORK" ? "Сохранено для безопасного повтора" : "Загружено";
    $("#version-status").textContent = state.outcome === "installed"
      ? `В demo-макете версия изменилась на ${state.installedVersion}. Реальная версия Плика не менялась.`
      : `Установленная версия: ${state.installedVersion}. Доступно в mock: ${state.outcome === "no_update" ? "обновлений нет" : state.targetVersion}.`;
    $("#start-button").disabled = Core.isBusy(state);
    $("#scenario").disabled = Core.isBusy(state);
    $("#install-location").disabled = Core.isBusy(state);
    $("#retry-button").hidden = state.phase !== "error" || state.errorCode === "UPDATE-UNSUPPORTED-BUILD";
    $("#retry-button").disabled = Core.isBusy(state);
    $("#pause-toggle").hidden = state.phase !== "downloading" && state.phase !== "paused";
    $("#pause-toggle").textContent = state.phase === "paused" ? "Продолжить загрузку" : "Приостановить загрузку";
    $("#pause-toggle").setAttribute("aria-pressed", String(state.phase === "paused"));
    renderSteps();
    renderDetails();
  }

  function start() {
    if (Core.isBusy(state)) return;
    const scenario = $("#scenario").value;
    const firstAttempt = !attempts.has(scenario);
    if (firstAttempt && scenario === "other-disk") $("#install-location").value = "another-disk";
    if (firstAttempt && (scenario === "disk" || scenario === "permission")) $("#install-location").value = "local";
    if (firstAttempt && scenario === "onedrive") $("#install-location").value = "onedrive";
    const isOlder = scenario === "older-version";
    state = Core.reduce(state, {
      type: "START",
      scenario,
      installedVersion: isOlder ? "older build (mock)" : undefined,
      targetVersion: isOlder ? "supported current build (mock)" : undefined
    });
    if (state.phase !== "checking") return;
    transportPaused = false;
    resumeWaiters.forEach((resolve) => resolve());
    resumeWaiters = [];
    const attempt = (attempts.get(scenario) || 0) + 1;
    attempts.set(scenario, attempt);
    transportSequence = 0;
    const generation = state.generation;
    render();
    runMock(scenario, generation, attempt).catch((error) => {
      emit("CHECK_FAILED", { code: "UPDATE-NETWORK", details: { reason: "mock_transport_error", message: String(error) } }, generation);
    });
  }

  async function runMock(scenario, generation, attempt) {
    await sleep(220);
    await waitWhilePaused();
    if (scenario === "network-tls" && attempt === 1) {
      emit("CHECK_FAILED", { code: "UPDATE-NETWORK", details: { stage: "check", transport: "TLS EOF", httpStatus: null } }, generation);
      return;
    }
    if (scenario === "app-running") {
      emit("CHECK_FAILED", { code: "UPDATE-APP-RUNNING", details: { stage: "check", runningInstances: 1 } }, generation);
      return;
    }
    if (scenario === "unsupported") {
      emit("CHECK_FAILED", { code: "UPDATE-UNSUPPORTED-BUILD", details: { stage: "check", os: "mock OS", architecture: "mock architecture" } }, generation);
      return;
    }
    if (scenario === "onedrive" && $("#install-location").value === "onedrive") {
      emit("CHECK_FAILED", { code: "UPDATE-SYNCED-DIR", details: { stage: "check", syncFolder: true, pathIncluded: false } }, generation);
      return;
    }
    if (scenario === "no-update") {
      emit("CHECK_NO_UPDATE", { details: { stage: "check", updatesAvailable: false } }, generation);
      return;
    }
    if (scenario === "disk" && $("#install-location").value !== "another-disk") {
      emit("CHECK_OK", { totalBytes: TOTAL_BYTES, targetVersion: "next (mock)" }, generation);
      emit("DOWNLOAD_FAILED", { code: "UPDATE-DISK", details: { stage: "download", requiredBytes: TOTAL_BYTES, availableBytes: 1200000 } }, generation);
      return;
    }

    const targetVersion = scenario === "older-version" ? "supported current build (mock)" : "next (mock)";
    emit("CHECK_OK", { totalBytes: TOTAL_BYTES, targetVersion }, generation);
    await sleep(180);
    await waitWhilePaused();
    if (scenario === "permission" && $("#install-location").value === "local") {
      emit("DOWNLOAD_PROGRESS", { receivedBytes: Math.floor(TOTAL_BYTES * 0.3) }, generation);
      emit("DOWNLOAD_FAILED", { code: "UPDATE-PERMISSION", details: { stage: "download", operation: "write mock package" } }, generation);
      return;
    }

    let received = state.receivedBytes;
    const chunk = Math.ceil(TOTAL_BYTES / 4);
    while (received < TOTAL_BYTES) {
      await sleep(180);
      await waitWhilePaused();
      received = Math.min(TOTAL_BYTES, received + chunk);
      emit("DOWNLOAD_PROGRESS", { receivedBytes: received }, generation);
      if ((scenario === "interrupted" || scenario === "stale") && attempt === 1 && received >= Math.floor(TOTAL_BYTES / 2)) {
        emit("DOWNLOAD_FAILED", { code: "UPDATE-NETWORK", details: { stage: "download", transport: "connection interrupted", resumable: true } }, generation);
        if (scenario === "stale") {
          const staleGeneration = generation;
          window.setTimeout(() => emit("DOWNLOAD_PROGRESS", { receivedBytes: TOTAL_BYTES }, staleGeneration), 1200);
        }
        return;
      }
      if (scenario === "network-tls" && attempt > 1 && received >= Math.floor(TOTAL_BYTES / 2)) break;
    }

    if (state.phase !== "downloading") return;
    emit("DOWNLOAD_PROGRESS", { receivedBytes: TOTAL_BYTES }, generation);
    await sleep(180);
    await waitWhilePaused();
    emit("VERIFY_START", {}, generation);
    await sleep(220);
    if (scenario === "integrity") {
      const expected = "a".repeat(64);
      const actual = "b".repeat(64);
      emit("VERIFY_RESULT", { matches: false, details: { expectedSha256: expected, actualSha256: actual, stage: "verify" } }, generation);
      return;
    }
    emit("VERIFY_RESULT", { matches: true, details: { digest: "synthetic mock digest", verified: true } }, generation);
    await sleep(220);
    if (scenario === "install-failure") {
      emit("INSTALL_FAILED", { details: { stage: "install", reason: "simulated failure", installedVersionBefore: state.installedVersion } }, generation);
      await sleep(240);
      emit("ROLLBACK_DONE", { details: { rollback: "simulated", installedVersionChanged: false } }, generation);
      return;
    }
    emit("INSTALL_OK", { details: { install: "simulated", installedVersionChangedInMockOnly: true } }, generation);
  }

  $("#start-button").addEventListener("click", start);
  $("#retry-button").addEventListener("click", start);
  $("#pause-toggle").addEventListener("click", () => {
    const generation = state.generation;
    if (state.phase === "downloading") {
      transportPaused = true;
      emit("PAUSE", {}, generation);
      return;
    }
    if (state.phase === "paused") {
      transportPaused = false;
      emit("RESUME", {}, generation);
      resumeWaiters.forEach((resolve) => resolve());
      resumeWaiters = [];
    }
  });
  $("#theme-toggle").addEventListener("click", (event) => {
    const dark = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    event.currentTarget.setAttribute("aria-pressed", String(dark));
    event.currentTarget.textContent = dark ? "Светлая тема" : "Тёмная тема";
  });
  $("#zoom-toggle").addEventListener("click", (event) => {
    const zoomed = document.documentElement.classList.toggle("is-zoomed");
    event.currentTarget.setAttribute("aria-pressed", String(zoomed));
    event.currentTarget.textContent = zoomed ? "Обычный масштаб" : "Масштаб 200%";
  });
  $("#copy-details").addEventListener("click", async () => {
    try {
      let copied = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(stateText.textContent);
          copied = true;
        } catch (error) {
          copied = false;
        }
      }
      if (!copied) {
        const buffer = document.createElement("textarea");
        buffer.value = stateText.textContent;
        buffer.setAttribute("readonly", "");
        buffer.className = "copy-buffer";
        document.body.appendChild(buffer);
        buffer.select();
        copied = document.execCommand("copy");
        buffer.remove();
      }
      if (!copied) throw new Error("clipboard unavailable");
      $("#copy-status").textContent = "Технические подробности скопированы.";
    } catch (error) {
      document.querySelector(".copy-buffer")?.remove();
      $("#copy-status").textContent = "Автокопирование недоступно. Выделите текст деталей вручную.";
    }
  });

  render();
})();
